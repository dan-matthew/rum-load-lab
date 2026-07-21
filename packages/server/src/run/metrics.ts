import type {
	EndpointConfig,
	HttpStatusClass,
	LatencyStats,
	MetricsSnapshot,
	RequestResult,
	RunStatus,
} from '../types.js';
import { EMPTY_LATENCY, EMPTY_STATUS_DISTRIBUTION } from '../types.js';

interface EndpointStats {
	sent: number;
	succeeded: number;
	failed: number;
	inFlight: number;
	latencies: number[];
	statusDistribution: Record<HttpStatusClass, number>;
	latestStatus: number | null;
}

export function statusClassFromCode(statusCode: number | null): HttpStatusClass {
	if (statusCode === null) return 'error';
	if (statusCode >= 200 && statusCode < 300) return '2xx';
	if (statusCode >= 300 && statusCode < 400) return '3xx';
	if (statusCode >= 400 && statusCode < 500) return '4xx';
	if (statusCode >= 500) return '5xx';
	return 'error';
}

export function computeLatencyStats(latencies: number[]): LatencyStats {
	if (!latencies.length) return { ...EMPTY_LATENCY };
	const sorted = [...latencies].sort((a, b) => a - b);
	const sum = sorted.reduce((total, value) => total + value, 0);
	return {
		min: sorted[0]!,
		max: sorted[sorted.length - 1]!,
		mean: sum / sorted.length,
		p50: percentile(sorted, 50),
		p90: percentile(sorted, 90),
		p95: percentile(sorted, 95),
		p99: percentile(sorted, 99),
	};
}

export function percentile(sorted: number[], p: number): number {
	if (sorted.length === 0) {
		return 0;
	}
	if (sorted.length === 1) {
		return sorted[0]!;
	}

	const index = (p / 100) * (sorted.length - 1);
	const lower = Math.floor(index);
	const upper = Math.ceil(index);
	if (lower === upper) {
		return sorted[lower]!;
	}

	const weight = index - lower;
	return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

export class MetricsCollector {
	private readonly endpointStats = new Map<string, EndpointStats>();
	private readonly allLatencies: number[] = [];
	private readonly statusDistribution: Record<HttpStatusClass, number> = {
		...EMPTY_STATUS_DISTRIBUTION,
	};
	private sent = 0;
	private succeeded = 0;
	private failed = 0;
	private inFlight = 0;
	private readonly timeSeries: MetricsSnapshot['timeSeries'] = [];
	private lastBucketAt = 0;

	constructor(endpoints: EndpointConfig[]) {
		for (const endpoint of endpoints.filter((item) => item.enabled)) {
			this.endpointStats.set(endpoint.id, {
				sent: 0,
				succeeded: 0,
				failed: 0,
				inFlight: 0,
				latencies: [],
				statusDistribution: { ...EMPTY_STATUS_DISTRIBUTION },
				latestStatus: null,
			});
		}
	}

	beginRequest(): void {
		this.inFlight += 1;
	}

	endRequest(result: RequestResult): void {
		this.inFlight = Math.max(0, this.inFlight - 1);
		this.sent += 1;
		this.allLatencies.push(result.latencyMs);
		this.statusDistribution[result.statusClass] += 1;

		const success =
			result.statusCode !== null && result.statusCode >= 200 && result.statusCode < 400;
		if (success) this.succeeded += 1;
		else this.failed += 1;

		const stats = this.endpointStats.get(result.endpointId);
		if (stats) {
			stats.sent += 1;
			stats.inFlight = Math.max(0, stats.inFlight - 1);
			stats.latencies.push(result.latencyMs);
			stats.statusDistribution[result.statusClass] += 1;
			stats.latestStatus = result.statusCode;
			if (success) stats.succeeded += 1;
			else stats.failed += 1;
		}

		const now = result.timestamp;
		if (!this.lastBucketAt || now - this.lastBucketAt >= 5_000) {
			this.timeSeries.push({
				t: now,
				sent: 1,
				succeeded: success ? 1 : 0,
				failed: success ? 0 : 1,
				p95: computeLatencyStats(this.allLatencies).p95,
			});
			this.lastBucketAt = now;
		} else {
			const bucket = this.timeSeries[this.timeSeries.length - 1];
			if (bucket) {
				bucket.sent += 1;
				if (success) bucket.succeeded += 1;
				else bucket.failed += 1;
				bucket.p95 = computeLatencyStats(this.allLatencies).p95;
			}
		}
	}

	getEndpointStats(): Map<string, EndpointStats> {
		return this.endpointStats;
	}

	snapshot(args: {
		status: RunStatus;
		startedAt: number;
		totalDurationSeconds: number;
		now: number;
		targetRps: number;
	}): MetricsSnapshot {
		const elapsedSeconds = Math.max(0, (args.now - args.startedAt) / 1000);
		const actualRps = elapsedSeconds > 0 ? this.sent / elapsedSeconds : 0;
		return {
			status: args.status,
			elapsedSeconds,
			totalDurationSeconds: args.totalDurationSeconds,
			sent: this.sent,
			succeeded: this.succeeded,
			failed: this.failed,
			inFlight: this.inFlight,
			actualRps,
			targetRps: args.targetRps,
			latency: computeLatencyStats(this.allLatencies),
			statusDistribution: { ...this.statusDistribution },
			timeSeries: [...this.timeSeries],
		};
	}
}
