import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { AppEnv } from './env.js';
import { RunManager, RunValidationError } from './run/manager.js';
import { redactUnknown } from './safety/redact.js';
import type {
	RunConfig,
	SessionCredentials,
	StartRunRequestBody,
	ValidateRequestBody,
} from './types.js';

export interface AppDependencies {
	env: AppEnv;
	runManager?: RunManager;
}

export function createApp(deps: AppDependencies): Hono {
	const { env } = deps;
	const runManager = deps.runManager ?? new RunManager(env);
	const app = new Hono();

	app.get('/health', (c) =>
		c.json({
			status: 'ok',
			env: env.NODE_ENV,
		}),
	);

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
