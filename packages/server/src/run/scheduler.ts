import type { Clock, EndpointConfig, TrafficConfig } from '../types.js';
import {
	applyRateCap,
	computeTotalRequests,
	normalizeEndpointWeights,
} from '../safety/validation.js';

export interface SchedulerOptions {
	endpoints: EndpointConfig[];
	traffic: TrafficConfig;
	maxRequestsPerHour: number;
	clock: Clock;
	onDispatch: (endpoint: EndpointConfig) => Promise<void>;
	signal?: AbortSignal;
	random?: () => number;
}

export interface SchedulerResult {
	totalRequests: number;
	effectiveTraffic: TrafficConfig;
}

/**
 * Turns weights into a guaranteed per-endpoint request count rather than a
 * per-request probability, so a short run always samples every endpoint.
 */
export function buildDispatchPlan(
	endpoints: EndpointConfig[],
	totalRequests: number,
): EndpointConfig[] {
	const enabled = endpoints.filter((endpoint) => endpoint.enabled && endpoint.weight > 0);
	if (enabled.length === 0) {
		throw new Error('No enabled endpoints available for selection');
	}
	if (totalRequests <= 0) {
		return [];
	}

	const totalWeight = enabled.reduce((sum, endpoint) => sum + endpoint.weight, 0);

	// Largest-remainder apportionment: floor each exact share, then hand the
	// leftover slots to the largest fractional remainders.
	const shares = enabled.map((endpoint) => {
		const exact = (endpoint.weight / totalWeight) * totalRequests;
		const count = Math.floor(exact);
		return { endpoint, count, remainder: exact - count };
	});

	const byRemainder = [...shares].sort((a, b) => b.remainder - a.remainder);
	let assigned = shares.reduce((sum, share) => sum + share.count, 0);
	for (let index = 0; assigned < totalRequests; index += 1, assigned += 1) {
		byRemainder[index % byRemainder.length]!.count += 1;
	}

	// Interleave so endpoints alternate across the run instead of firing in
	// contiguous blocks: each slot goes to whichever endpoint is furthest
	// behind its own pace.
	const cursors = shares
		.filter((share) => share.count > 0)
		.map((share) => ({ endpoint: share.endpoint, count: share.count, done: 0 }));

	const plan: EndpointConfig[] = [];
	while (plan.length < totalRequests) {
		let pick: (typeof cursors)[number] | undefined;
		let pickPosition = Number.POSITIVE_INFINITY;
		for (const cursor of cursors) {
			if (cursor.done >= cursor.count) continue;
			const position = (cursor.done + 0.5) / cursor.count;
			if (position < pickPosition) {
				pick = cursor;
				pickPosition = position;
			}
		}
		if (!pick) break;
		pick.done += 1;
		plan.push(pick.endpoint);
	}

	return plan;
}

export function createRealClock(): Clock {
	return {
		now: () => Date.now(),
		setTimeout: (fn, ms) => setTimeout(fn, ms),
		clearTimeout: (id) => clearTimeout(id),
	};
}

function wait(clock: Clock, ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) {
		return Promise.resolve();
	}

	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException('Aborted', 'AbortError'));
			return;
		}

		const timer = clock.setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);

		const onAbort = () => {
			clock.clearTimeout(timer);
			reject(new DOMException('Aborted', 'AbortError'));
		};

		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

export async function runScheduler(options: SchedulerOptions): Promise<SchedulerResult> {
	const {
		endpoints,
		traffic,
		maxRequestsPerHour,
		clock,
		onDispatch,
		signal,
		random = Math.random,
	} = options;

	const effectiveTraffic = applyRateCap(traffic, maxRequestsPerHour);
	const totalRequests = computeTotalRequests(traffic, maxRequestsPerHour);
	const plan = buildDispatchPlan(normalizeEndpointWeights(endpoints), totalRequests);
	const durationMs = effectiveTraffic.durationSeconds * 1000;
	const baseInterval = totalRequests > 0 ? durationMs / totalRequests : durationMs;

	let inFlight = 0;
	const maxInFlight = effectiveTraffic.maxInFlight;
	const startTime = clock.now();

	const pending: Promise<void>[] = [];

	const dispatchOne = async (endpoint: EndpointConfig): Promise<void> => {
		inFlight += 1;
		try {
			await onDispatch(endpoint);
		} finally {
			inFlight -= 1;
		}
	};

	for (let index = 0; index < totalRequests; index += 1) {
		if (signal?.aborted) {
			break;
		}

		while (inFlight >= maxInFlight) {
			if (signal?.aborted) {
				break;
			}
			await wait(clock, 10, signal);
		}

		if (signal?.aborted) {
			break;
		}

		const jitterFactor =
			effectiveTraffic.jitter > 0 ? 1 + (random() * 2 - 1) * effectiveTraffic.jitter : 1;
		const scheduledAt = startTime + index * baseInterval * jitterFactor;
		const delay = Math.max(0, scheduledAt - clock.now());
		await wait(clock, delay, signal);

		if (signal?.aborted) {
			break;
		}

		const endpoint = plan[index];
		if (!endpoint) {
			break;
		}
		pending.push(dispatchOne(endpoint));
	}

	await Promise.all(pending);

	return { totalRequests, effectiveTraffic };
}
