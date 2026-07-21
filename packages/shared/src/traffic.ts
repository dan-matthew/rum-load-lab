export interface WeightedEndpoint {
	id: string;
	weight: number;
	enabled: boolean;
}

export interface NormalizedWeight {
	id: string;
	weight: number;
	percentage: number;
}

export interface PlannedRequestsResult {
	raw: number;
	planned: number;
	rounded: boolean;
}

export interface EndpointAllocation {
	id: string;
	count: number;
}

/** Default jitter magnitude as a fraction of the base interval (±20%). */
export const JITTER_FACTOR = 0.2;

/**
 * Converts enabled endpoint weights into percentage shares (0–100).
 * Disabled endpoints receive 0%.
 */
export function normalizeWeights(endpoints: readonly WeightedEndpoint[]): NormalizedWeight[] {
	const enabled = endpoints.filter((endpoint) => endpoint.enabled);
	const totalWeight = enabled.reduce((sum, endpoint) => sum + endpoint.weight, 0);

	if (totalWeight === 0) {
		return endpoints.map((endpoint) => ({
			id: endpoint.id,
			weight: endpoint.weight,
			percentage: 0,
		}));
	}

	return endpoints.map((endpoint) => {
		if (!endpoint.enabled) {
			return {
				id: endpoint.id,
				weight: endpoint.weight,
				percentage: 0,
			};
		}

		return {
			id: endpoint.id,
			weight: endpoint.weight,
			percentage: (endpoint.weight / totalWeight) * 100,
		};
	});
}

/**
 * Estimates how many requests fit in a run window at the target hourly rate.
 */
export function calculatePlannedRequests(
	durationMs: number,
	requestsPerHour: number,
): PlannedRequestsResult {
	const raw = (durationMs / 3_600_000) * requestsPerHour;
	const planned = Math.round(raw);

	return {
		raw,
		planned,
		rounded: planned !== raw,
	};
}

/**
 * Distributes a planned request total across endpoints using largest-remainder allocation.
 */
export function calculateEndpointAllocations(
	plannedTotal: number,
	weights: readonly Pick<NormalizedWeight, 'id' | 'percentage'>[],
): EndpointAllocation[] {
	if (plannedTotal <= 0 || weights.length === 0) {
		return weights.map((weight) => ({ id: weight.id, count: 0 }));
	}

	const totalPercentage = weights.reduce((sum, weight) => sum + weight.percentage, 0);
	if (totalPercentage === 0) {
		return weights.map((weight) => ({ id: weight.id, count: 0 }));
	}

	const exact = weights.map((weight) => ({
		id: weight.id,
		exact: (plannedTotal * weight.percentage) / totalPercentage,
	}));

	const allocations = exact.map((entry) => ({
		id: entry.id,
		count: Math.floor(entry.exact),
		remainder: entry.exact - Math.floor(entry.exact),
	}));

	let remaining = plannedTotal - allocations.reduce((sum, entry) => sum + entry.count, 0);

	const byRemainder = [...allocations].sort((a, b) => b.remainder - a.remainder);
	for (let index = 0; index < byRemainder.length && remaining > 0; index += 1) {
		const target = allocations.find((entry) => entry.id === byRemainder[index]!.id);
		if (target) {
			target.count += 1;
			remaining -= 1;
		}
	}

	return allocations.map((entry) => ({ id: entry.id, count: entry.count }));
}

/** Milliseconds between requests at a steady target rate. */
export function calculateIntervalMs(requestsPerHour: number): number {
	if (requestsPerHour <= 0) {
		return Number.POSITIVE_INFINITY;
	}

	return 3_600_000 / requestsPerHour;
}

/**
 * Applies bounded random jitter to a base interval.
 * When disabled, returns the base unchanged.
 */
export function applyJitter(
	baseMs: number,
	jitterEnabled: boolean,
	random: () => number = Math.random,
): number {
	if (!jitterEnabled || baseMs <= 0) {
		return baseMs;
	}

	const offsetRange = baseMs * JITTER_FACTOR;
	const offset = (random() * 2 - 1) * offsetRange;
	return Math.max(0, baseMs + offset);
}

/** Caps a requested rate or count to a maximum allowed value. */
export function enforceRateCap(requested: number, maxCap: number): number {
	if (maxCap < 0) {
		return requested;
	}

	return Math.min(requested, maxCap);
}
