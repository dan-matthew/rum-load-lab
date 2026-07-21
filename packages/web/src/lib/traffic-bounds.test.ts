import { describe, expect, it } from 'vitest';
import { clampTotalRequests, defaultTotalForDuration, getRequestBounds } from './traffic-bounds';

describe('traffic bounds', () => {
	it('caps totals based on duration and server max rate', () => {
		expect(getRequestBounds(300, 500)).toEqual({ minTotal: 1, maxTotal: 41 });
		expect(clampTotalRequests(100, 300, 500)).toBe(41);
	});

	it('picks a sensible default when duration changes', () => {
		expect(defaultTotalForDuration(300)).toBe(25);
	});
});
