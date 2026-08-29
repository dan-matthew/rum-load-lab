import { computeLatencyStats } from './metrics.js';
import type {
	EndpointConfig,
	EndpointReportRow,
	MetricsSnapshot,
	RequestResult,
	RunReport,
	RunStatus,
	TrafficConfig,
} from '../types.js';
import type { MetricsCollector } from './metrics.js';

export function buildRunReport(params: {
	runId: string;
	startedAt: number;
	finishedAt: number;
	status: RunStatus;
	traffic: TrafficConfig;
	endpoints: EndpointConfig[];
	metrics: MetricsCollector;
	totals: MetricsSnapshot;
	requests: RequestResult[];
}): RunReport {
	const endpointRows: EndpointReportRow[] = [];

	for (const endpoint of params.endpoints) {
		if (!endpoint.enabled) {
			continue;
		}

		const stats = params.metrics.getEndpointStats().get(endpoint.id);
		if (!stats) {
			continue;
		}

		const host = safeHost(endpoint.url);

		endpointRows.push({
			endpointId: endpoint.id,
			name: endpoint.name,
			method: endpoint.method,
			host,
			sent: stats.sent,
			succeeded: stats.succeeded,
			failed: stats.failed,
			latency: computeLatencyStats(stats.latencies),
			statusDistribution: { ...stats.statusDistribution },
		});
	}

	return {
		runId: params.runId,
		startedAt: params.startedAt,
		finishedAt: params.finishedAt,
		status: params.status,
		traffic: params.traffic,
		endpoints: endpointRows,
		totals: params.totals,
		requests: params.requests,
	};
}

function safeHost(url: string): string {
	try {
		return new URL(url).hostname;
	} catch {
		return '';
	}
}
