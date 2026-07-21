import { describe, expect, it } from 'vitest';

import { calculatePercentiles } from './latency.js';

describe('calculatePercentiles', () => {
	it('returns zeros for an empty input', () => {
		expect(calculatePercentiles([])).toEqual({
			p50: 0,
			p90: 0,
			p95: 0,
			p99: 0,
			min: 0,
			max: 0,
			avg: 0,
		});
	});

	it('computes summary stats for a single value', () => {
		expect(calculatePercentiles([100])).toEqual({
			p50: 100,
			p90: 100,
			p95: 100,
			p99: 100,
			min: 100,
			max: 100,
			avg: 100,
		});
	});

	it('computes interpolated percentiles for multiple values', () => {
		const latencies = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
		const result = calculatePercentiles(latencies);

		expect(result.min).toBe(10);
		expect(result.max).toBe(100);
		expect(result.avg).toBe(55);
		expect(result.p50).toBeCloseTo(55);
		expect(result.p90).toBeCloseTo(91);
		expect(result.p95).toBeCloseTo(95.5);
		expect(result.p99).toBeCloseTo(99.1);
	});

	it('sorts values before computing percentiles', () => {
		const result = calculatePercentiles([100, 10, 50]);
		expect(result.min).toBe(10);
		expect(result.max).toBe(100);
		expect(result.p50).toBe(50);
	});
});
