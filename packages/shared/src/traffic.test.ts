import { describe, expect, it } from 'vitest';

import {
	JITTER_FACTOR,
	applyJitter,
	calculateEndpointAllocations,
	calculateIntervalMs,
	calculatePlannedRequests,
	enforceRateCap,
	normalizeWeights,
} from './traffic.js';

describe('normalizeWeights', () => {
	it('converts enabled weights to percentages', () => {
		const result = normalizeWeights([
			{ id: 'a', weight: 30, enabled: true },
			{ id: 'b', weight: 70, enabled: true },
		]);

		expect(result).toEqual([
			{ id: 'a', weight: 30, percentage: 30 },
			{ id: 'b', weight: 70, percentage: 70 },
		]);
	});

	it('assigns 0% to disabled endpoints', () => {
		const result = normalizeWeights([
			{ id: 'a', weight: 50, enabled: true },
			{ id: 'b', weight: 50, enabled: false },
		]);

		expect(result).toEqual([
			{ id: 'a', weight: 50, percentage: 100 },
			{ id: 'b', weight: 50, percentage: 0 },
		]);
	});

	it('returns all zeros when no enabled endpoints have weight', () => {
		const result = normalizeWeights([
			{ id: 'a', weight: 10, enabled: false },
			{ id: 'b', weight: 20, enabled: false },
		]);

		expect(result.every((entry) => entry.percentage === 0)).toBe(true);
	});
});

describe('calculatePlannedRequests', () => {
	it('computes planned requests for one hour', () => {
		const result = calculatePlannedRequests(3_600_000, 1_200);
		expect(result.raw).toBe(1_200);
		expect(result.planned).toBe(1_200);
		expect(result.rounded).toBe(false);
	});

	it('rounds fractional totals and reports rounding', () => {
		const result = calculatePlannedRequests(30_000, 600);
		expect(result.raw).toBe(5);
		expect(result.planned).toBe(5);
		expect(result.rounded).toBe(false);

		const rounded = calculatePlannedRequests(45_000, 600);
		expect(rounded.raw).toBe(7.5);
		expect(rounded.planned).toBe(8);
		expect(rounded.rounded).toBe(true);
	});
});

describe('calculateEndpointAllocations', () => {
	it('allocates counts using largest remainder', () => {
		const weights = [
			{ id: 'a', percentage: 33.33 },
			{ id: 'b', percentage: 33.33 },
			{ id: 'c', percentage: 33.34 },
		];

		const result = calculateEndpointAllocations(10, weights);
		const total = result.reduce((sum, entry) => sum + entry.count, 0);

		expect(total).toBe(10);
		expect(result.find((entry) => entry.id === 'c')?.count).toBeGreaterThanOrEqual(3);
	});

	it('returns zeros for empty or zero totals', () => {
		const weights = [{ id: 'a', percentage: 100 }];
		expect(calculateEndpointAllocations(0, weights)).toEqual([{ id: 'a', count: 0 }]);
		expect(calculateEndpointAllocations(5, [{ id: 'a', percentage: 0 }])).toEqual([
			{ id: 'a', count: 0 },
		]);
	});
});

describe('calculateIntervalMs', () => {
	it('returns ms between requests for a target hourly rate', () => {
		expect(calculateIntervalMs(3_600)).toBe(1_000);
		expect(calculateIntervalMs(1_800)).toBe(2_000);
	});

	it('returns infinity for non-positive rates', () => {
		expect(calculateIntervalMs(0)).toBe(Number.POSITIVE_INFINITY);
	});
});

describe('applyJitter', () => {
	it('returns the base interval when jitter is disabled', () => {
		expect(applyJitter(1_000, false)).toBe(1_000);
	});

	it('applies a bounded offset when jitter is enabled', () => {
		const base = 1_000;
		const min = base - base * JITTER_FACTOR;
		const max = base + base * JITTER_FACTOR;

		const low = applyJitter(base, true, () => 0);
		const high = applyJitter(base, true, () => 1);

		expect(low).toBeCloseTo(min);
		expect(high).toBeCloseTo(max);
	});

	it('never returns negative intervals', () => {
		expect(applyJitter(1, true, () => 0)).toBeGreaterThanOrEqual(0);
	});
});

describe('enforceRateCap', () => {
	it('caps requested values to the maximum', () => {
		expect(enforceRateCap(100, 50)).toBe(50);
		expect(enforceRateCap(25, 50)).toBe(25);
	});

	it('returns requested when cap is negative', () => {
		expect(enforceRateCap(100, -1)).toBe(100);
	});
});
