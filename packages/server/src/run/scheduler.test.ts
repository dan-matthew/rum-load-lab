import { describe, expect, it } from 'vitest';
import { buildDispatchPlan, runScheduler } from './scheduler.js';
import type { Clock, EndpointConfig, TrafficConfig } from '../types.js';

const endpoints: EndpointConfig[] = [
	{
		id: 'a',
		name: 'A',
		url: 'https://app.iterable.com/a',
		method: 'GET',
		headers: [],
		weight: 2,
		enabled: true,
		validation: { status: 'valid', issues: [] },
	},
	{
		id: 'b',
		name: 'B',
		url: 'https://app.iterable.com/b',
		method: 'GET',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'valid', issues: [] },
	},
];

const traffic: TrafficConfig = {
	durationSeconds: 10,
	totalRequests: 10,
	maxInFlight: 5,
	timeoutMs: 30000,
	jitter: 0,
};

function createDeferredClock(): Clock {
	let now = 0;
	return {
		now: () => now,
		setTimeout: (fn, ms) => {
			now += ms;
			return setTimeout(fn, 0) as unknown as ReturnType<typeof setTimeout>;
		},
		clearTimeout: (id) => {
			clearTimeout(id);
		},
	};
}

describe('runScheduler', () => {
	it('dispatches the configured total over duration', async () => {
		const dispatched: string[] = [];

		const result = await runScheduler({
			endpoints,
			traffic: {
				...traffic,
				durationSeconds: 360,
				totalRequests: 50,
			},
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			random: () => 0.1,
			onDispatch: async (endpoint) => {
				dispatched.push(endpoint.id);
			},
		});

		expect(result.totalRequests).toBe(50);
		expect(dispatched).toHaveLength(50);
	});

	it('selects multiple endpoints via weighted distribution', async () => {
		const counts = new Map<string, number>();
		let call = 0;

		await runScheduler({
			endpoints,
			traffic: {
				...traffic,
				durationSeconds: 360,
				totalRequests: 50,
			},
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			random: () => {
				call += 1;
				return call % 3 === 0 ? 0.9 : 0.1;
			},
			onDispatch: async (endpoint) => {
				counts.set(endpoint.id, (counts.get(endpoint.id) ?? 0) + 1);
			},
		});

		expect((counts.get('a') ?? 0) > 0).toBe(true);
		expect((counts.get('b') ?? 0) > 0).toBe(true);
	});

	it('respects max in-flight limit', async () => {
		let inFlight = 0;
		let maxObserved = 0;

		await runScheduler({
			endpoints,
			traffic: {
				...traffic,
				maxInFlight: 2,
				durationSeconds: 60,
				totalRequests: 6,
			},
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			onDispatch: async () => {
				inFlight += 1;
				maxObserved = Math.max(maxObserved, inFlight);
				await new Promise((resolve) => setTimeout(resolve, 5));
				inFlight -= 1;
			},
		});

		expect(maxObserved).toBeLessThanOrEqual(2);
	});

	it('stops dispatching when cancelled', async () => {
		const controller = new AbortController();
		const dispatched: string[] = [];

		await runScheduler({
			endpoints,
			traffic: { ...traffic, durationSeconds: 30, totalRequests: 30 },
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			signal: controller.signal,
			onDispatch: async (endpoint) => {
				dispatched.push(endpoint.id);
				if (dispatched.length === 3) {
					controller.abort();
				}
			},
		});

		expect(dispatched.length).toBeLessThan(30);
	});

	it('gives every enabled endpoint a turn when totals match endpoint count', async () => {
		const dispatched: string[] = [];
		const three = [
			...endpoints.map((endpoint) => ({ ...endpoint, weight: 1 })),
			{ ...endpoints[0]!, id: 'c', name: 'C', weight: 1 },
		];

		await runScheduler({
			endpoints: three,
			traffic: { ...traffic, durationSeconds: 60, totalRequests: 3 },
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			onDispatch: async (endpoint) => {
				dispatched.push(endpoint.id);
			},
		});

		expect([...dispatched].sort()).toEqual(['a', 'b', 'c']);
	});

	it('clamps totals to the server cap for the selected duration', async () => {
		const result = await runScheduler({
			endpoints,
			traffic: {
				...traffic,
				durationSeconds: 36,
				totalRequests: 5000,
			},
			maxRequestsPerHour: 500,
			clock: createDeferredClock(),
			onDispatch: async () => {},
		});

		expect(result.effectiveTraffic.totalRequests).toBe(5);
		expect(result.totalRequests).toBe(5);
	});
});

describe('buildDispatchPlan', () => {
	it('allocates counts proportional to weight', () => {
		const plan = buildDispatchPlan(endpoints, 30);
		const counts = plan.reduce<Record<string, number>>((acc, endpoint) => {
			acc[endpoint.id] = (acc[endpoint.id] ?? 0) + 1;
			return acc;
		}, {});

		expect(plan).toHaveLength(30);
		expect(counts).toEqual({ a: 20, b: 10 });
	});

	it('interleaves endpoints instead of dispatching contiguous blocks', () => {
		const plan = buildDispatchPlan(endpoints, 6).map((endpoint) => endpoint.id);

		expect(plan).toEqual(['a', 'b', 'a', 'a', 'b', 'a']);
	});

	it('distributes remainder slots so the total is always exact', () => {
		const plan = buildDispatchPlan(endpoints, 7);

		expect(plan).toHaveLength(7);
	});

	it('skips disabled endpoints', () => {
		const plan = buildDispatchPlan(
			[endpoints[0]!, { ...endpoints[1]!, enabled: false }],
			4,
		);

		expect(plan.every((endpoint) => endpoint.id === 'a')).toBe(true);
		expect(plan).toHaveLength(4);
	});

	it('throws when nothing is enabled', () => {
		expect(() =>
			buildDispatchPlan(
				endpoints.map((endpoint) => ({ ...endpoint, enabled: false })),
				4,
			),
		).toThrow(/No enabled endpoints/);
	});
});
