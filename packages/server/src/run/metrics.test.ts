import { describe, expect, it } from 'vitest';
import { computeLatencyStats, percentile } from './metrics.js';

describe('percentile', () => {
	it('returns 0 for empty input', () => {
		expect(percentile([], 95)).toBe(0);
	});

	it('computes p50 and p95 for known dataset', () => {
		const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
		expect(percentile(values, 50)).toBeCloseTo(55, 0);
		expect(percentile(values, 95)).toBeCloseTo(95.5, 0);
	});
});

describe('computeLatencyStats', () => {
	it('returns zeros for empty values', () => {
		const stats = computeLatencyStats([]);
		expect(stats).toEqual({
			p50: 0,
			p90: 0,
			p95: 0,
			p99: 0,
			min: 0,
			max: 0,
			mean: 0,
		});
	});

	it('computes aggregate stats', () => {
		const stats = computeLatencyStats([100, 200, 300, 400, 500]);
		expect(stats.min).toBe(100);
		expect(stats.max).toBe(500);
		expect(stats.mean).toBe(300);
		expect(stats.p50).toBe(300);
		expect(stats.p95).toBeGreaterThan(400);
	});
});
