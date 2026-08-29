export const DEFAULT_ANALYTICS_V2_DASHBOARD_URL =
	'https://app.datadoghq.com/dashboard/ix5-m56-idm/analyticsv2-endpoints';

/**
 * AnalyticsV2 requests enter through Boss, which is where the Iterable-Client
 * header is turned into the `@iterable.client` span tag. Downstream services
 * never receive the tag, so lab traces are only findable on this service.
 */
export const LAB_TRACE_SERVICE = 'boss';

export function rumLoadLabClientWildcard(sessionPrefix: string): string {
	return `rum-load-lab-${sessionPrefix.trim()}*`;
}

export function datadogTracesUrl(options: {
	sessionPrefix: string;
	fromMs: number;
	toMs: number;
	baseUrl?: string;
}): string {
	const base = options.baseUrl ?? 'https://app.datadoghq.com';
	const query = `service:${LAB_TRACE_SERVICE} @iterable.client:${rumLoadLabClientWildcard(options.sessionPrefix)}`;
	const params = new URLSearchParams({
		query,
		start: String(options.fromMs),
		end: String(options.toMs),
		paused: 'true',
		historicalData: 'true',
	});
	return `${base.replace(/\/$/, '')}/apm/traces?${params.toString()}`;
}

export function datadogDashboardUrl(options: {
	dashboardUrl?: string | null;
	fromMs: number;
	toMs: number;
}): string {
	const raw = options.dashboardUrl?.trim() || DEFAULT_ANALYTICS_V2_DASHBOARD_URL;
	const url = new URL(raw);
	url.searchParams.set('from_ts', String(options.fromMs));
	url.searchParams.set('to_ts', String(options.toMs));
	url.searchParams.set('live', 'false');
	return url.toString();
}
