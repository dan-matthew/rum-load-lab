import type { AppEnv } from '../env.js';
import { expandCredentialPairs } from '../auth/expand-credential-pairs.js';
import { executeRequest } from './executor.js';
import { MetricsCollector } from './metrics.js';
import { buildRunReport } from './report.js';
import { createRealClock, runScheduler } from './scheduler.js';
import { applyRateCap, validateRunConfig } from '../safety/validation.js';
import type {
	MetricsSnapshot,
	RequestResult,
	RunConfig,
	RunReport,
	RunStatus,
	SessionCredentials,
	ValidationIssue,
} from '../types.js';

export type SseEventType = 'metrics' | 'result' | 'done';

export interface SseEvent {
	type: SseEventType;
	data: unknown;
}

type SseSubscriber = (event: SseEvent) => void;

interface ActiveRun {
	id: string;
	status: RunStatus;
	config: RunConfig;
	effectiveTraffic: ReturnType<typeof applyRateCap>;
	startedAt: number;
	finishedAt: number | null;
	metrics: MetricsCollector;
	subscribers: Set<SseSubscriber>;
	abortController: AbortController;
	report: RunReport | null;
	metricsInterval: ReturnType<typeof setInterval> | null;
	results: RequestResult[];
}

export class RunManager {
	private activeRun: ActiveRun | null = null;
	private extraBusy: () => boolean = () => false;

	constructor(private readonly env: AppEnv) {}

	setBusyCheck(fn: () => boolean): void {
		this.extraBusy = fn;
	}

	validate(
		config: RunConfig,
		credentials?: SessionCredentials,
	): {
		valid: boolean;
		issues: ValidationIssue[];
		effectiveTraffic: ReturnType<typeof applyRateCap>;
	} {
		const issues = validateRunConfig(
			config,
			{
				allowedHostnames: this.env.allowedHostnames,
				maxRequestsPerHour: this.env.MAX_REQUESTS_PER_HOUR,
			},
			credentials,
		);

		const hasErrors = issues.some((issue) => issue.severity === 'error');
		const effectiveTraffic = applyRateCap(config.traffic, this.env.MAX_REQUESTS_PER_HOUR);

		return {
			valid: !hasErrors,
			issues,
			effectiveTraffic,
		};
	}

	async startRun(config: RunConfig, credentials: SessionCredentials): Promise<{ runId: string }> {
		const validation = this.validate(config, credentials);
		if (!validation.valid) {
			throw new RunValidationError(validation.issues);
		}

		if (this.activeRun && !this.isTerminal(this.activeRun.status)) {
			throw new Error('A run is already in progress');
		}
		if (this.extraBusy()) {
			throw new Error('An experiment is already in progress');
		}

		const expandedConfig: RunConfig = {
			...config,
			endpoints: expandCredentialPairs(config.endpoints),
		};

		const runId = crypto.randomUUID();
		const abortController = new AbortController();
		const metrics = new MetricsCollector(expandedConfig.endpoints);
		const effectiveTraffic = validation.effectiveTraffic;
		const clock = createRealClock();

		const run: ActiveRun = {
			id: runId,
			status: 'starting',
			config: expandedConfig,
			effectiveTraffic,
			startedAt: clock.now(),
			finishedAt: null,
			metrics,
			subscribers: new Set(),
			abortController,
			report: null,
			metricsInterval: null,
			results: [],
		};

		this.activeRun = run;
		this.emit(run, { type: 'metrics', data: this.snapshot(run) });

		void this.executeRun(run, credentials, clock);

		return { runId };
	}

	subscribe(runId: string, subscriber: SseSubscriber): () => void {
		const run = this.getRun(runId);
		run.subscribers.add(subscriber);

		subscriber({
			type: 'metrics',
			data: this.snapshot(run),
		});

		if (this.isTerminal(run.status)) {
			subscriber({
				type: 'done',
				data: { status: run.status, runId: run.id },
			});
		}

		return () => {
			run.subscribers.delete(subscriber);
		};
	}

	cancelRun(runId: string): void {
		const run = this.getRun(runId);
		if (this.isTerminal(run.status)) {
			return;
		}

		run.status = 'cancelling';
		run.abortController.abort();
		this.emit(run, { type: 'metrics', data: this.snapshot(run) });
	}

	getReport(runId: string): RunReport {
		const run = this.getRun(runId);
		if (!run.report) {
			throw new Error('Report is not available yet');
		}
		return run.report;
	}

	private async executeRun(
		run: ActiveRun,
		credentials: SessionCredentials,
		clock: ReturnType<typeof createRealClock>,
	): Promise<void> {
		run.status = 'running';

		run.metricsInterval = setInterval(() => {
			this.emit(run, { type: 'metrics', data: this.snapshot(run) });
		}, 750);

		try {
			await runScheduler({
				endpoints: run.config.endpoints,
				traffic: run.config.traffic,
				maxRequestsPerHour: this.env.MAX_REQUESTS_PER_HOUR,
				clock,
				signal: run.abortController.signal,
				onDispatch: async (endpoint) => {
					if (run.abortController.signal.aborted) {
						return;
					}

					const first = await this.dispatchOne(run, endpoint, credentials);

					const shouldRetry =
						Boolean(run.effectiveTraffic.retryTransient) &&
						isTransientGatewayStatus(first.statusCode) &&
						!run.abortController.signal.aborted;

					if (shouldRetry) {
						await this.dispatchOne(run, endpoint, credentials, {
							asRetryAfter: first.statusCode,
						});
					}
				},
			});

			run.status = run.abortController.signal.aborted ? 'cancelled' : 'completed';
		} catch (error) {
			if (!run.abortController.signal.aborted) {
				run.status = 'failed';
				console.error('Run failed:', error);
			} else {
				run.status = 'cancelled';
			}
		} finally {
			if (run.metricsInterval) {
				clearInterval(run.metricsInterval);
				run.metricsInterval = null;
			}

			run.finishedAt = clock.now();
			const totals = this.snapshot(run);
			run.report = buildRunReport({
				runId: run.id,
				startedAt: run.startedAt,
				finishedAt: run.finishedAt,
				status: run.status,
				traffic: run.effectiveTraffic,
				endpoints: run.config.endpoints,
				metrics: run.metrics,
				totals,
				requests: run.results,
			});

			this.emit(run, { type: 'metrics', data: totals });
			this.emit(run, { type: 'done', data: { status: run.status, runId: run.id } });
		}
	}

	private async dispatchOne(
		run: ActiveRun,
		endpoint: ActiveRun['config']['endpoints'][number],
		credentials: SessionCredentials,
		options?: { asRetryAfter?: number | null },
	): Promise<RequestResult> {
		run.metrics.beginRequest();
		this.emit(run, { type: 'metrics', data: this.snapshot(run) });

		const { result } = await executeRequest({
			endpoint,
			credentials,
			iterableClient: run.config.iterableClient,
			timeoutMs: run.effectiveTraffic.timeoutMs,
			allowedHostnames: this.env.allowedHostnames,
			signal: run.abortController.signal,
		});

		const tagged =
			options?.asRetryAfter != null
				? {
						...result,
						endpointName: `${result.endpointName} · retry`,
					}
				: result;

		run.metrics.endRequest(tagged);
		run.results.push(tagged);
		this.emit(run, { type: 'result', data: tagged });
		this.emit(run, { type: 'metrics', data: this.snapshot(run) });

		return tagged;
	}

	private snapshot(run: ActiveRun): MetricsSnapshot {
		return run.metrics.snapshot({
			status: run.status,
			startedAt: run.startedAt,
			totalDurationSeconds: run.effectiveTraffic.durationSeconds,
			now: Date.now(),
			targetRps: run.effectiveTraffic.totalRequests / run.effectiveTraffic.durationSeconds,
		});
	}

	private emit(run: ActiveRun, event: SseEvent): void {
		for (const subscriber of run.subscribers) {
			subscriber(event);
		}
	}

	private getRun(runId: string): ActiveRun {
		if (!this.activeRun || this.activeRun.id !== runId) {
			throw new Error('Run not found');
		}
		return this.activeRun;
	}

	private isTerminal(status: RunStatus): boolean {
		return status === 'completed' || status === 'cancelled' || status === 'failed';
	}

	hasActiveRun(): boolean {
		return Boolean(this.activeRun && !this.isTerminal(this.activeRun.status));
	}
}

export class RunValidationError extends Error {
	constructor(public readonly issues: ValidationIssue[]) {
		super('Run configuration is invalid');
		this.name = 'RunValidationError';
	}
}

function isTransientGatewayStatus(statusCode: number | null): boolean {
	return (
		statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504
	);
}

export type { RequestResult, RunReport, MetricsSnapshot };
