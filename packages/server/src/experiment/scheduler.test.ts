import { describe, expect, it } from 'vitest';
import {
	abortableSleep,
	createSeededRandom,
	DEFAULT_SAME_ORG_CACHE_COOLDOWN_MS,
	estimatedSuiteDurationMs,
	randomizedGapMs,
	selectCooldownAwareVisit,
	shuffledSuiteVisits,
	suiteVisitCooldownKey,
} from './scheduler.js';

describe('experiment suite scheduler', () => {
	it('builds every target/group visit once in reproducible random order', () => {
		const build = () =>
			shuffledSuiteVisits(['org-a', 'org-b'], ['today', '7d'], createSeededRandom('seed-1'));
		expect(build()).toEqual(build());
		expect(
			build()
				.map(({ target, group }) => `${target}:${group}`)
				.sort(),
		).toEqual(['org-a:7d', 'org-a:today', 'org-b:7d', 'org-b:today']);
	});

	it('derives duration and bounded randomized gaps from physical request rate', () => {
		expect(estimatedSuiteDurationMs(4480, 200)).toBe(22.4 * 60 * 60 * 1000);
		const gap = randomizedGapMs(16, 200, createSeededRandom('gap'));
		expect(gap).toBeGreaterThanOrEqual(2.4 * 60 * 1000);
		expect(gap).toBeLessThanOrEqual(7.2 * 60 * 1000);
	});

	it('skips cooling targets and only waits when none are eligible', () => {
		const visits = [
			{ target: 'org-a', group: 'second' },
			{ target: 'org-b', group: 'first' },
		];
		const lastVisited = new Map([['org-a', 9_500]]);
		expect(selectCooldownAwareVisit(visits, String, lastVisited, 1_000, 10_000)).toEqual({
			index: 1,
			waitMs: 0,
		});
		expect(
			selectCooldownAwareVisit(
				[{ target: 'org-a', group: 'second' }],
				String,
				lastVisited,
				1_000,
				10_000,
			),
		).toEqual({ index: 0, waitMs: 500 });
	});

	it('keys cooldown by org so two projects in the same org share the cache window', () => {
		expect(DEFAULT_SAME_ORG_CACHE_COOLDOWN_MS).toBe(3_600_000);
		expect(suiteVisitCooldownKey({ id: '3273:22535', orgId: 3273 })).toBe('org:3273');
		expect(suiteVisitCooldownKey({ id: '3273:99999', orgId: 3273 })).toBe('org:3273');
		const visits = [
			{ target: { id: '3273:22535', orgId: 3273 }, group: 'control' },
			{ target: { id: '3273:99999', orgId: 3273 }, group: 'grouped' },
			{ target: { id: '2263:10526', orgId: 2263 }, group: 'control' },
		];
		const lastVisited = new Map([['org:3273', 9_500]]);
		expect(
			selectCooldownAwareVisit(visits, suiteVisitCooldownKey, lastVisited, 1_000, 10_000),
		).toEqual({ index: 2, waitMs: 0 });
	});

	it('cancels a pending randomized delay', async () => {
		const controller = new AbortController();
		const startedAt = Date.now();
		const pending = abortableSleep(10_000, controller.signal);
		controller.abort();
		await pending;
		expect(Date.now() - startedAt).toBeLessThan(100);
	});
});
