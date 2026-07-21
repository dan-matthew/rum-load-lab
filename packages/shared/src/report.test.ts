import { describe, expect, it } from 'vitest';

import {
	buildAggregateSnapshot,
	buildReportSnapshot,
	sanitizeReportForExport,
	type RequestSample,
} from './report.js';

const traffic = {
	durationMs: 60_000,
	targetRequestsPerHour: 600,
	maxInFlight: 5,
	requestTimeoutMs: 10_000,
	jitterEnabled: false,
};

const endpoints = [
	{
		id: 'ep-a',
		name: 'Campaigns',
		url: 'https://api.example.com/campaigns',
		method: 'GET' as const,
		weight: 60,
		enabled: true,
	},
	{
		id: 'ep-b',
		name: 'Lists',
		url: 'https://api.example.com/lists',
		method: 'POST' as const,
		body: '{"page":1}',
		weight: 40,
		enabled: true,
	},
];

const samples: RequestSample[] = [
	{
		endpointId: 'ep-a',
		latencyMs: 100,
		statusClass: '2xx',
		succeeded: true,
		timestamp: 1_000,
	},
	{
		endpointId: 'ep-a',
		latencyMs: 200,
		statusClass: '4xx',
		succeeded: false,
		timestamp: 2_000,
	},
	{
		endpointId: 'ep-b',
		latencyMs: 300,
		statusClass: '2xx',
		succeeded: true,
		timestamp: 3_000,
	},
];

const credentials = {
	iterableSession: 'fake-session-for-tests',
	defaultXsrfToken: 'fake-xsrf-for-tests',
};

describe('buildReportSnapshot', () => {
	it('builds per-endpoint and total metrics', () => {
		const report = buildReportSnapshot({
			runId: 'run-123',
			startedAt: 1_000,
			finishedAt: 61_000,
			status: 'completed',
			traffic,
			endpoints,
			samples,
			credentials,
		});

		expect(report.runId).toBe('run-123');
		expect(report.endpoints).toHaveLength(2);
		expect(report.totals.sent).toBe(3);
		expect(report.totals.succeeded).toBe(2);
		expect(report.totals.failed).toBe(1);
		expect(report.endpoints[0]?.sent).toBe(2);
		expect(report.endpoints[1]?.sent).toBe(1);
		expect(report.credentials).toEqual(credentials);
	});
});

describe('buildAggregateSnapshot', () => {
	it('returns aggregate metrics only', () => {
		const aggregate = buildAggregateSnapshot(samples);
		expect(aggregate.sent).toBe(3);
		expect(aggregate.statusDistribution['2xx']).toBe(2);
		expect(aggregate.statusDistribution['4xx']).toBe(1);
	});
});

describe('sanitizeReportForExport', () => {
	it('strips credentials and redacts sensitive values', () => {
		const report = buildReportSnapshot({
			runId: 'run-456',
			startedAt: 1_000,
			finishedAt: 2_000,
			status: 'completed',
			traffic,
			endpoints,
			samples,
			credentials,
		});

		const sanitized = sanitizeReportForExport(report);

		expect(sanitized.credentials).toBeUndefined();
		expect('credentials' in sanitized).toBe(false);
	});
});
