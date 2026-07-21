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
	const weightedEndpoints = normalizeEndpointWeights(endpoints);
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

		const endpoint = selectWeightedEndpointWithRandom(weightedEndpoints, random);
		pending.push(dispatchOne(endpoint));
	}

	await Promise.all(pending);

	return { totalRequests, effectiveTraffic };
}

function selectWeightedEndpointWithRandom(
	endpoints: EndpointConfig[],
	random: () => number,
): EndpointConfig {
	const enabled = endpoints.filter((endpoint) => endpoint.enabled && endpoint.weight > 0);
	if (enabled.length === 0) {
		throw new Error('No enabled endpoints available for selection');
	}

	const total = enabled.reduce((sum, endpoint) => sum + endpoint.weight, 0);
	const roll = random() * total;
	let cumulative = 0;
	for (const endpoint of enabled) {
		cumulative += endpoint.weight;
		if (roll <= cumulative) {
			return endpoint;
		}
	}

	return enabled[enabled.length - 1]!;
}
