/** Server default; UI uses this for bounds until /api/validate returns effective limits. */
export const DEFAULT_MAX_REQUESTS_PER_HOUR = 500;

/** Target rate used to pick a sensible default total when duration changes. */
export const DEFAULT_TARGET_REQUESTS_PER_HOUR = 300;

export interface RequestBounds {
	minTotal: number;
	maxTotal: number;
}

export function getRequestBounds(
	durationSeconds: number,
	maxRequestsPerHour = DEFAULT_MAX_REQUESTS_PER_HOUR,
): RequestBounds {
	const maxTotal = Math.max(1, Math.floor((durationSeconds / 3600) * maxRequestsPerHour));
	return { minTotal: 1, maxTotal };
}

export function clampTotalRequests(
	totalRequests: number,
	durationSeconds: number,
	maxRequestsPerHour = DEFAULT_MAX_REQUESTS_PER_HOUR,
): number {
	const { minTotal, maxTotal } = getRequestBounds(durationSeconds, maxRequestsPerHour);
	return Math.min(maxTotal, Math.max(minTotal, Math.round(totalRequests)));
}

export function defaultTotalForDuration(
	durationSeconds: number,
	targetRequestsPerHour = DEFAULT_TARGET_REQUESTS_PER_HOUR,
	maxRequestsPerHour = DEFAULT_MAX_REQUESTS_PER_HOUR,
): number {
	const ideal = Math.round((durationSeconds / 3600) * targetRequestsPerHour);
	return clampTotalRequests(ideal, durationSeconds, maxRequestsPerHour);
}

export function impliedRequestsPerHour(totalRequests: number, durationSeconds: number): number {
	if (durationSeconds <= 0) return 0;
	return (totalRequests / durationSeconds) * 3600;
}

export function averageIntervalSeconds(totalRequests: number, durationSeconds: number): number {
	if (totalRequests <= 0) return durationSeconds;
	return durationSeconds / totalRequests;
}

export function formatTrafficSummary(totalRequests: number, durationSeconds: number): string {
	const rph = impliedRequestsPerHour(totalRequests, durationSeconds);
	const interval = averageIntervalSeconds(totalRequests, durationSeconds);
	return `${totalRequests} request${totalRequests === 1 ? '' : 's'} over ${durationSeconds}s · ~${Math.round(rph)} req/hr · ~${interval.toFixed(1)}s apart`;
}
