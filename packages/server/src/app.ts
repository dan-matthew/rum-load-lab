import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { streamSSE } from 'hono/streaming';
import type { AppEnv } from './env.js';
import { ExperimentManager, ExperimentValidationError } from './experiment/manager.js';
import { openLabDatabase, SqliteUnavailableError } from './experiment/store.js';
import { HarvestManager, HarvestValidationError } from './harvest/manager.js';
import type {
	ExperimentTargetMetadata,
	HarvestedTarget,
	HarvestTargetInput,
} from './harvest/types.js';
import { RunManager, RunValidationError } from './run/manager.js';
import { redactUnknown } from './safety/redact.js';
import type {
	RunConfig,
	SessionCredentials,
	StartRunRequestBody,
	ValidateRequestBody,
} from './types.js';
import type {
	CreateExperimentInput,
	ExperimentArmInput,
	ResponseSelector,
} from './experiment/types.js';

export interface AppDependencies {
	env: AppEnv;
	runManager?: RunManager;
	/** `null` serves load runs only and answers 503 on experiment routes. */
	experimentManager?: ExperimentManager | null;
	harvestManager?: HarvestManager;
}

export function createApp(deps: AppDependencies): Hono {
	const { env } = deps;
	const runManager = deps.runManager ?? new RunManager(env);
	const harvestManager = deps.harvestManager ?? new HarvestManager();
	const experimentManager =
		deps.experimentManager !== undefined
			? deps.experimentManager
			: new ExperimentManager(env, openLabDatabase(env.SQLITE_PATH));

	if (experimentManager) {
		runManager.setBusyCheck(() => experimentManager.hasActiveExperiment());
		experimentManager.setBusyCheck(() => runManager.hasActiveRun());
	}

	function experiments(): ExperimentManager {
		if (!experimentManager) throw new SqliteUnavailableError();
		return experimentManager;
	}

	const app = new Hono();

	const requireExperiments = createMiddleware(async (c, next) => {
		if (!experimentManager) {
			return c.json({ error: new SqliteUnavailableError().message }, 503);
		}
		await next();
	});

	app.use('/api/sessions', requireExperiments);
	app.use('/api/sessions/*', requireExperiments);
	app.use('/api/experiments/*', requireExperiments);

	app.get('/health', (c) =>
		c.json({
			status: 'ok',
			env: env.NODE_ENV,
		}),
	);

	app.post('/api/harvest/targets', async (c) => {
		try {
			const body = (await c.req.json()) as {
				credentials: SessionCredentials;
				targets: HarvestTargetInput[];
			};
			const targets = await harvestManager.harvest({
				credentials: body.credentials,
				targets: body.targets,
			});
			return c.json({ targets });
		} catch (error) {
			if (error instanceof HarvestValidationError) {
				return c.json({ error: error.message }, 400);
			}
			return c.json({ error: redactUnknown(error) }, 500);
		}
	});

	app.post('/api/validate', async (c) => {
		try {
			const body = (await c.req.json()) as ValidateRequestBody;
			const result = runManager.validate(body.config, body.credentials);
			return c.json({
				valid: result.valid,
				issues: result.issues,
				effectiveTraffic: result.effectiveTraffic,
			});
		} catch (error) {
			return c.json({ error: redactUnknown(error) }, 400);
		}
	});

	app.post('/api/runs', async (c) => {
		try {
			const body = (await c.req.json()) as StartRunRequestBody;
			const { runId } = await runManager.startRun(body.config, body.credentials);
			return c.json({ runId }, 201);
		} catch (error) {
			if (error instanceof RunValidationError) {
				return c.json({ error: 'Invalid configuration', issues: error.issues }, 400);
			}
			if (error instanceof Error && error.message.includes('already in progress')) {
				return c.json({ error: error.message }, 409);
			}
			return c.json({ error: redactUnknown(error) }, 500);
		}
	});

	app.get('/api/runs/:id/events', (c) => {
		const runId = c.req.param('id');

		return streamSSE(c, async (stream) => {
			let unsubscribe: (() => void) | undefined;

			try {
				await new Promise<void>((resolve, reject) => {
					try {
						unsubscribe = runManager.subscribe(runId, (event) => {
							void stream.writeSSE({
								event: event.type,
								data: JSON.stringify(event.data),
							});

							if (event.type === 'done') {
								resolve();
							}
						});
					} catch (error) {
						reject(error);
					}
				});
			} catch (error) {
				await stream.writeSSE({
					event: 'done',
					data: JSON.stringify({
						status: 'failed',
						error: redactUnknown(error),
					}),
				});
			} finally {
				unsubscribe?.();
			}
		});
	});

	app.post('/api/runs/:id/cancel', (c) => {
		try {
			const runId = c.req.param('id');
			runManager.cancelRun(runId);
			return c.json({ ok: true });
		} catch (error) {
			return c.json({ error: redactUnknown(error) }, 404);
		}
	});

	app.get('/api/runs/:id/report', (c) => {
		try {
			const runId = c.req.param('id');
			const report = runManager.getReport(runId);
			return c.json(report);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const status = message.includes('not found') ? 404 : 409;
			return c.json({ error: redactUnknown(error) }, status);
		}
	});

	app.get('/api/sessions', (c) => c.json({ sessions: experiments().listSessions() }));

	app.post('/api/sessions', async (c) => {
		try {
			const body = (await c.req.json()) as { name?: string; datadogDashboardUrl?: string };
			const session = experiments().createSession({
				name: body.name ?? '',
				datadogDashboardUrl: body.datadogDashboardUrl,
			});
			return c.json({ session }, 201);
		} catch (error) {
			if (error instanceof ExperimentValidationError) {
				return c.json({ error: 'Invalid session', issues: error.issues }, 400);
			}
			return c.json({ error: redactUnknown(error) }, 500);
		}
	});

	app.patch('/api/sessions/:id', async (c) => {
		try {
			const body = (await c.req.json()) as { datadogDashboardUrl?: string | null };
			const session = experiments().patchSession(
				c.req.param('id'),
				body.datadogDashboardUrl ?? null,
			);
			return c.json({ session });
		} catch (error) {
			if (error instanceof ExperimentValidationError) {
				return c.json({ error: 'Invalid session', issues: error.issues }, 400);
			}
			const message = error instanceof Error ? error.message : String(error);
			return c.json({ error: redactUnknown(error) }, message.includes('not found') ? 404 : 500);
		}
	});

	app.get('/api/sessions/:id/experiments', (c) => {
		return c.json({ experiments: experiments().listExperiments(c.req.param('id')) });
	});

	app.post('/api/sessions/:id/experiments', async (c) => {
		try {
			const body = (await c.req.json()) as {
				name?: string;
				roundCount?: number;
				timeoutMs?: number;
				selectors?: ResponseSelector[];
				arms?: ExperimentArmInput[];
				targets?: ExperimentTargetMetadata[];
				suite?: CreateExperimentInput['suite'];
			};
			const experiment = experiments().createExperiment({
				sessionId: c.req.param('id'),
				name: body.name ?? '',
				roundCount: body.roundCount ?? 1,
				timeoutMs: body.timeoutMs ?? 300_000,
				selectors: body.selectors ?? [],
				arms: body.arms ?? [],
				targets: body.targets ?? [],
				suite: body.suite,
			});
			return c.json({ experiment }, 201);
		} catch (error) {
			if (error instanceof ExperimentValidationError) {
				return c.json({ error: 'Invalid experiment', issues: error.issues }, 400);
			}
			return c.json({ error: redactUnknown(error) }, 500);
		}
	});

	app.get('/api/experiments/:id', (c) => {
		try {
			return c.json({ experiment: experiments().getDetail(c.req.param('id')) });
		} catch (error) {
			return c.json({ error: redactUnknown(error) }, 404);
		}
	});

	app.post('/api/experiments/:id/start', async (c) => {
		try {
			const body = (await c.req.json()) as {
				credentials: SessionCredentials;
				targets?: HarvestedTarget[];
			};
			const { experimentId } = await experiments().startExperiment({
				experimentId: c.req.param('id'),
				credentials: body.credentials,
				targets: body.targets,
			});
			return c.json({ experimentId }, 202);
		} catch (error) {
			if (error instanceof ExperimentValidationError) {
				return c.json({ error: 'Invalid experiment', issues: error.issues }, 400);
			}
			if (error instanceof Error && error.message.includes('already in progress')) {
				return c.json({ error: error.message }, 409);
			}
			const message = error instanceof Error ? error.message : String(error);
			const status = message.includes('not found') ? 404 : 400;
			return c.json({ error: redactUnknown(error) }, status);
		}
	});

	app.get('/api/experiments/:id/events', (c) => {
		const experimentId = c.req.param('id');
		return streamSSE(c, async (stream) => {
			let unsubscribe: (() => void) | undefined;
			try {
				await new Promise<void>((resolve, reject) => {
					try {
						unsubscribe = experiments().subscribe(experimentId, (event) => {
							void stream.writeSSE({
								event: event.type,
								data: JSON.stringify(event.data),
							});
							if (event.type === 'done') resolve();
						});
					} catch (error) {
						reject(error);
					}
				});
			} catch (error) {
				await stream.writeSSE({
					event: 'done',
					data: JSON.stringify({ error: redactUnknown(error) }),
				});
			} finally {
				unsubscribe?.();
			}
		});
	});

	app.post('/api/experiments/:id/cancel', (c) => {
		try {
			experiments().cancelExperiment(c.req.param('id'));
			return c.json({ ok: true });
		} catch (error) {
			return c.json({ error: redactUnknown(error) }, 404);
		}
	});

	return app;
}

export function isRunConfig(value: unknown): value is RunConfig {
	return (
		typeof value === 'object' &&
		value !== null &&
		'endpoints' in value &&
		'traffic' in value &&
		'iterableClient' in value
	);
}

export function isSessionCredentials(value: unknown): value is SessionCredentials {
	return (
		typeof value === 'object' &&
		value !== null &&
		'iterableSession' in value &&
		'xsrfToken' in value
	);
}
