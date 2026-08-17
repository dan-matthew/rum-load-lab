import { describe, expect, it } from 'vitest';
import { MetricsCollector } from './metrics.js';
import { buildRunReport } from './report.js';
import type { EndpointConfig, TrafficConfig } from '../types.js';

const endpoints: EndpointConfig[] = [
	{
		id: 'e1',
		name: 'Campaigns',
		url: 'https://app.iterable.com/api/campaigns',
		method: 'GET',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'valid', issues: [] },
	},
];

const traffic: TrafficConfig = {
	durationSeconds: 60,
	totalRequests: 5,
	maxInFlight: 5,
	timeoutMs: 30000,
	jitter: 0,
};

describe('buildRunReport', () => {
	it('generates endpoint rows and totals', () => {
		const metrics = new MetricsCollector(endpoints);
		const result = {
			id: 'r1',
			endpointId: 'e1',
			endpointName: 'Campaigns',
			method: 'GET' as const,
			timestamp: Date.now(),
			latencyMs: 120,
			statusCode: 200,
			statusClass: '2xx' as const,
			responseBody: '{"ok":true}',
		};

		metrics.beginRequest();
		metrics.endRequest(result);

		const totals = metrics.snapshot({
			status: 'completed',
			startedAt: Date.now() - 1000,
			totalDurationSeconds: 60,
			now: Date.now(),
			targetRps: 0.1,
		});

		const report = buildRunReport({
			runId: 'run-1',
			startedAt: Date.now() - 1000,
			finishedAt: Date.now(),
			status: 'completed',
			traffic,
			endpoints,
			metrics,
			totals,
			requests: [result],
		});

		expect(report.runId).toBe('run-1');
		expect(report.endpoints).toHaveLength(1);
		expect(report.endpoints[0]?.sent).toBe(1);
		expect(report.endpoints[0]?.host).toBe('app.iterable.com');
		expect(report.totals.sent).toBe(1);
		expect(report.requests).toHaveLength(1);
		expect(report.requests[0]?.responseBody).toBe('{"ok":true}');
	});
});
