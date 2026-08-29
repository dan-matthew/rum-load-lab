import { describe, expect, it } from 'vitest';
import { buildRequestAuth } from '../auth/build-request.js';
import {
	applyTrafficLimits,
	clampTotalRequests,
	computeTotalRequests,
	getRequestBounds,
	validateScenario,
	validateRunConfig,
} from '../safety/validation.js';
import type { RunConfig } from '../types.js';

const baseConfig: RunConfig = {
	endpoints: [
		{
			id: '1',
			name: 'Campaigns',
			url: 'https://app.iterable.com/api/campaigns',
			method: 'GET',
			headers: [],
			weight: 1,
			enabled: true,
			validation: { status: 'valid', issues: [] },
		},
	],
	traffic: {
		durationSeconds: 60,
		totalRequests: 5,
		maxInFlight: 5,
		timeoutMs: 30_000,
		jitter: 0.1,
	},
	iterableClient: 'rum-load-lab',
};

describe('validation', () => {
	it('requires iterable session unless endpoints use account pairs', () => {
		const issues = validateRunConfig(
			baseConfig,
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
			{ iterableSession: '', xsrfToken: 'token-abc' },
		);
		expect(issues.some((issue) => issue.path.includes('iterableSession'))).toBe(true);
	});

	it('allows empty global credentials when every enabled endpoint has pairs', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						credentialPairs: [
							{
								id: 'a',
								iterableSession: 'session-a',
								xsrfToken: 'xsrf-a',
							},
						],
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
			{ iterableSession: '', xsrfToken: '' },
		);
		expect(issues.some((issue) => issue.path.includes('credentials'))).toBe(false);
	});

	it('rejects incomplete credential pairs', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						credentialPairs: [
							{ id: 'a', iterableSession: 'session-a', xsrfToken: '' },
						],
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
			{ iterableSession: 'session', xsrfToken: 'xsrf' },
		);
		expect(issues.some((issue) => issue.path.includes('credentialPairs'))).toBe(true);
	});

	it('enforces https urls', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						url: 'http://app.iterable.com/api/campaigns',
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
		);
		expect(issues.some((issue) => issue.message.includes('HTTPS'))).toBe(true);
	});

	it('rejects totals above duration-based cap', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				traffic: { ...baseConfig.traffic, durationSeconds: 300, totalRequests: 100 },
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
		);
		expect(issues.some((issue) => issue.path === 'traffic.totalRequests')).toBe(true);
	});

	it('rejects Iterable-Client on endpoint headers', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						headers: [{ id: 'h1', name: 'Iterable-Client', value: 'custom' }],
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
		);
		expect(issues.some((issue) => issue.message.includes('managed globally'))).toBe(true);
	});

	it('rejects a chain prelude on a disallowed host', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						method: 'POST',
						body: '{"campaignIds":[]}',
						chain: {
							url: 'https://evil.example.com/campaigns-for-metrics',
							method: 'POST',
							body: '{}',
							select: 'campaignId',
							assignTo: 'campaignIds',
						},
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
		);
		expect(issues.some((issue) => issue.path.includes('chain') && issue.message.includes('allowlist'))).toBe(
			true,
		);
	});

	it('validates every scenario step URL and unique step name', () => {
		const issues = validateScenario(
			{
				...baseConfig.endpoints[0]!,
				steps: [
					{
						name: 'table',
						url: 'https://app.iterable.com/analyticsv2/table',
						method: 'POST',
						body: '{}',
					},
					{
						name: 'TABLE',
						url: 'https://evil.example.com/analyticsv2/table',
						method: 'POST',
						body: '{}',
					},
				],
			},
			['app.iterable.com'],
		);
		expect(issues.some((issue) => issue.message.includes('unique'))).toBe(true);
		expect(issues.some((issue) => issue.message.includes('allowlist'))).toBe(true);
	});

	it('does not allow scenario endpoints in ordinary load runs', () => {
		const issues = validateRunConfig(
			{
				...baseConfig,
				endpoints: [
					{
						...baseConfig.endpoints[0]!,
						steps: [
							{
								name: 'table',
								url: 'https://app.iterable.com/analyticsv2/table',
								method: 'POST',
							},
						],
					},
				],
			},
			{ allowedHostnames: ['app.iterable.com'], maxRequestsPerHour: 500 },
		);
		expect(issues.some((issue) => issue.message.includes('experiment arms'))).toBe(true);
	});
});

describe('request bounds', () => {
	it('scales max total with duration', () => {
		expect(getRequestBounds(300, 500)).toEqual({ minTotal: 1, maxTotal: 41 });
		expect(getRequestBounds(3600, 500)).toEqual({ minTotal: 1, maxTotal: 500 });
	});

	it('clamps totals to bounds', () => {
		expect(clampTotalRequests(100, 300, 500)).toBe(41);
		expect(
			applyTrafficLimits({ ...baseConfig.traffic, totalRequests: 100 }, 500).totalRequests,
		).toBe(8);
	});

	it('uses explicit total for scheduling', () => {
		expect(computeTotalRequests(baseConfig.traffic, 500)).toBe(5);
	});
});

describe('auth', () => {
	it('builds cookie and xsrf header values', () => {
		const auth = buildRequestAuth(
			{ iterableSession: 'session-abc', xsrfToken: 'xsrf-abc' },
			baseConfig.endpoints[0]!,
		);
		expect(auth.cookie).toContain('ITERABLE_SESSION=session-abc');
		expect(auth.cookie).toContain('XSRF-TOKEN=xsrf-abc');
		expect(auth.xsrfToken).toBe('xsrf-abc');
	});
});
