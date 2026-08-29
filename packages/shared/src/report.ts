import type { EndpointConfig, GlobalCredentials, HttpMethod, TrafficConfig } from './schemas.js';
import { calculatePercentiles, type PercentileResult } from './latency.js';
import { redactSecrets } from './redact.js';

export type RunStatus =
	| 'idle'
	| 'starting'
	| 'running'
	| 'paused'
	| 'cancelling'
	| 'completed'
	| 'failed';

export type HttpStatusClass = '2xx' | '3xx' | '4xx' | '5xx' | 'error';

export interface RequestSample {
	endpointId: string;
	latencyMs: number;
	statusClass: HttpStatusClass;
	succeeded: boolean;
	timestamp: number;
}

export interface AggregateMetrics {
	sent: number;
	succeeded: number;
	failed: number;
	latency: PercentileResult;
	statusDistribution: Record<HttpStatusClass, number>;
}

export interface EndpointReport {
	endpointId: string;
	name: string;
	method: HttpMethod;
	url: string;
	sent: number;
	succeeded: number;
	failed: number;
	latency: PercentileResult;
	statusDistribution: Record<HttpStatusClass, number>;
}

export interface RunReport {
	runId: string;
	startedAt: number;
	finishedAt: number;
	status: RunStatus;
	traffic: TrafficConfig;
	endpoints: EndpointReport[];
	totals: AggregateMetrics;
	credentials?: GlobalCredentials;
}

const EMPTY_STATUS_DISTRIBUTION: Record<HttpStatusClass, number> = {
	'2xx': 0,
	'3xx': 0,
	'4xx': 0,
	'5xx': 0,
	error: 0,
};

function emptyStatusDistribution(): Record<HttpStatusClass, number> {
	return { ...EMPTY_STATUS_DISTRIBUTION };
}

function buildAggregateMetrics(samples: readonly RequestSample[]): AggregateMetrics {
	const statusDistribution = emptyStatusDistribution();
	let succeeded = 0;

	for (const sample of samples) {
		statusDistribution[sample.statusClass] += 1;
		if (sample.succeeded) {
			succeeded += 1;
		}
	}

	const latencies = samples.map((sample) => sample.latencyMs);

	return {
		sent: samples.length,
		succeeded,
		failed: samples.length - succeeded,
		latency: calculatePercentiles(latencies),
		statusDistribution,
	};
}

export interface BuildReportSnapshotInput {
	runId: string;
	startedAt: number;
	finishedAt: number;
	status: RunStatus;
	traffic: TrafficConfig;
	endpoints: readonly EndpointConfig[];
	samples: readonly RequestSample[];
	credentials?: GlobalCredentials;
}

/**
 * Builds a complete run report from raw request samples and configuration.
 */
export function buildReportSnapshot(input: BuildReportSnapshotInput): RunReport {
	const endpointReports = input.endpoints.map((endpoint) => {
		const endpointSamples = input.samples.filter((sample) => sample.endpointId === endpoint.id);
		const metrics = buildAggregateMetrics(endpointSamples);

		return {
			endpointId: endpoint.id,
			name: endpoint.name,
			method: endpoint.method,
			url: endpoint.url ?? endpoint.steps?.[0]?.url ?? '',
			sent: metrics.sent,
			succeeded: metrics.succeeded,
			failed: metrics.failed,
			latency: metrics.latency,
			statusDistribution: metrics.statusDistribution,
		};
	});

	return {
		runId: input.runId,
		startedAt: input.startedAt,
		finishedAt: input.finishedAt,
		status: input.status,
		traffic: input.traffic,
		endpoints: endpointReports,
		totals: buildAggregateMetrics(input.samples),
		credentials: input.credentials,
	};
}

/**
 * Builds aggregate metrics only (for streaming snapshots).
 */
export function buildAggregateSnapshot(samples: readonly RequestSample[]): AggregateMetrics {
	return buildAggregateMetrics(samples);
}

/**
 * Removes credentials and redacts sensitive values before export.
 */
export function sanitizeReportForExport({ credentials, ...report }: RunReport): RunReport {
	void credentials;
	return redactSecrets(report) as RunReport;
}
