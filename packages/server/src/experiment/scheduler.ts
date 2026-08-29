export interface SuiteVisit<TTarget, TGroup> {
	target: TTarget;
	group: TGroup;
}

/**
 * Time proxy for Postgres/`shared_buffers` + OS page-cache cooling. The lab
 * cannot observe actual invalidation, so the same org is withheld until this
 * window elapses.
 */
export const DEFAULT_SAME_ORG_CACHE_COOLDOWN_MS = 3_600_000;

export function suiteVisitCooldownKey(target: {
	id?: string;
	orgId?: number | null;
} | null): string {
	if (target?.orgId != null) return `org:${target.orgId}`;
	return target?.id ?? 'session';
}

/** Small deterministic PRNG so persisted seeds reproduce visit order and jitter. */
export function createSeededRandom(seed: string): () => number {
	let state = 2166136261;
	for (const char of seed) {
		state ^= char.charCodeAt(0);
		state = Math.imul(state, 16777619);
	}
	return () => {
		state += 0x6d2b79f5;
		let value = state;
		value = Math.imul(value ^ (value >>> 15), value | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

export function shuffledSuiteVisits<TTarget, TGroup>(
	targets: TTarget[],
	groups: TGroup[],
	random: () => number,
): Array<SuiteVisit<TTarget, TGroup>> {
	const visits = targets.flatMap((target) => groups.map((group) => ({ target, group })));
	for (let index = visits.length - 1; index > 0; index -= 1) {
		const swap = Math.floor(random() * (index + 1));
		[visits[index], visits[swap]] = [visits[swap]!, visits[index]!];
	}
	return visits;
}

export function selectCooldownAwareVisit<TTarget, TGroup>(
	visits: Array<SuiteVisit<TTarget, TGroup>>,
	targetKey: (target: TTarget) => string,
	lastVisitedAt: ReadonlyMap<string, number>,
	minGapMs: number,
	now: number,
): { index: number; waitMs: number } {
	let earliestEligibleAt = Number.POSITIVE_INFINITY;
	for (const [index, visit] of visits.entries()) {
		const eligibleAt = (lastVisitedAt.get(targetKey(visit.target)) ?? Number.NEGATIVE_INFINITY) + minGapMs;
		if (eligibleAt <= now) return { index, waitMs: 0 };
		earliestEligibleAt = Math.min(earliestEligibleAt, eligibleAt);
	}
	return {
		index: 0,
		waitMs: Number.isFinite(earliestEligibleAt) ? Math.max(0, earliestEligibleAt - now) : 0,
	};
}

/**
 * Randomize each gap around its rate-derived mean while keeping the expected
 * physical request rate unchanged. The first visit starts immediately.
 */
export function randomizedGapMs(
	requestCount: number,
	requestsPerHour: number,
	random: () => number,
): number {
	const mean = (requestCount / requestsPerHour) * 60 * 60 * 1000;
	return Math.round(mean * (0.5 + random()));
}

export function estimatedSuiteDurationMs(totalRequests: number, requestsPerHour: number): number {
	return (totalRequests / requestsPerHour) * 60 * 60 * 1000;
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	if (ms <= 0 || signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const timer = setTimeout(done, ms);
		function done() {
			signal.removeEventListener('abort', done);
			clearTimeout(timer);
			resolve();
		}
		signal.addEventListener('abort', done, { once: true });
		if (signal.aborted) {
			done();
		}
	});
}
