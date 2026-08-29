import { describe, expect, it } from 'vitest';
import { datadogDashboardUrl, datadogTracesUrl, rumLoadLabClientWildcard } from './datadog.js';

describe('datadog helpers', () => {
	it('builds APM trace links for the session prefix and window', () => {
		const url = datadogTracesUrl({
			sessionPrefix: 'ab1c2',
			fromMs: 1000,
			toMs: 2000,
		});
		expect(url).toContain('/apm/traces');
		expect(url).toContain(encodeURIComponent('service:boss'));
		expect(url).toContain(encodeURIComponent('@iterable.client:rum-load-lab-ab1c2*'));
		expect(url).toContain('start=1000');
		expect(url).toContain('end=2000');
		expect(rumLoadLabClientWildcard('ab1c2')).toBe('rum-load-lab-ab1c2*');
	});

	it('pins a dashboard URL to the experiment window', () => {
		const url = datadogDashboardUrl({
			dashboardUrl: 'https://app.datadoghq.com/dashboard/ix5-m56-idm/analyticsv2-endpoints',
			fromMs: 111,
			toMs: 222,
		});
		expect(url).toContain('from_ts=111');
		expect(url).toContain('to_ts=222');
		expect(url).toContain('live=false');
	});
});
