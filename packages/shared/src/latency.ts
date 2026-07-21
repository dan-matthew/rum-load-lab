export interface PercentileResult {
	p50: number;
	p90: number;
	p95: number;
	p99: number;
	min: number;
	max: number;
	avg: number;
}

function percentile(sorted: number[], p: number): number {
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

/**
 * Computes latency summary statistics from a list of millisecond samples.
 */
export function calculatePercentiles(latencies: readonly number[]): PercentileResult {
	if (latencies.length === 0) {
		return {
			p50: 0,
			p90: 0,
			p95: 0,
			p99: 0,
			min: 0,
			max: 0,
			avg: 0,
		};
	}

	const sorted = [...latencies].sort((a, b) => a - b);
	const sum = sorted.reduce((total, value) => total + value, 0);

	return {
		p50: percentile(sorted, 50),
		p90: percentile(sorted, 90),
		p95: percentile(sorted, 95),
		p99: percentile(sorted, 99),
		min: sorted[0]!,
		max: sorted[sorted.length - 1]!,
		avg: sum / sorted.length,
	};
}
