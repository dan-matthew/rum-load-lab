import { describe, expect, it } from 'vitest';

import {
	EndpointConfigSchema,
	GlobalCredentialsSchema,
	RunConfigurationSchema,
	RunStartRequestSchema,
	TrafficConfigSchema,
} from './schemas.js';

const validEndpoint = {
	id: 'ep-1',
	name: 'List campaigns',
	url: 'https://api.example.com/campaigns',
	method: 'GET' as const,
	weight: 10,
	enabled: true,
};

const validTraffic = {
	durationMs: 60_000,
	targetRequestsPerHour: 600,
	maxInFlight: 5,
	requestTimeoutMs: 10_000,
	jitterEnabled: true,
};

const validCredentials = {
	iterableSession: 'fake-session-value',
	defaultXsrfToken: 'fake-xsrf-token',
};

describe('EndpointConfigSchema', () => {
	it('accepts a valid HTTPS GET endpoint without a body', () => {
		const result = EndpointConfigSchema.safeParse(validEndpoint);
		expect(result.success).toBe(true);
	});

	it('rejects non-HTTPS URLs', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			url: 'http://api.example.com/campaigns',
		});
		expect(result.success).toBe(false);
	});

	it('rejects non-positive weights', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			weight: 0,
		});
		expect(result.success).toBe(false);
	});

	it('rejects GET requests with a body', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			body: '{"foo":"bar"}',
		});
		expect(result.success).toBe(false);
	});

	it('accepts POST with valid JSON body', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			method: 'POST',
			body: '{"name":"test-campaign"}',
		});
		expect(result.success).toBe(true);
	});

	it('rejects POST with invalid JSON body', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			method: 'POST',
			body: '{not-json',
		});
		expect(result.success).toBe(false);
	});

	it('allows POST without a body', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			method: 'POST',
		});
		expect(result.success).toBe(true);
	});

	it('accepts optional custom headers and xsrf override', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			xsrfTokenOverride: 'override-token',
			customHeaders: [{ name: 'X-Custom', value: 'value' }],
		});
		expect(result.success).toBe(true);
	});

	it('accepts credential pairs', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			credentialPairs: [
				{
					id: 'pair-1',
					label: 'Sandbox',
					iterableSession: 'session-value',
					xsrfToken: 'xsrf-value',
				},
			],
		});
		expect(result.success).toBe(true);
	});

	it('accepts a chained prelude request', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			method: 'POST',
			body: '{"campaignIds":[]}',
			chain: {
				url: 'https://api.example.com/campaigns-for-metrics',
				method: 'POST',
				body: '{"includeNoMetrics":false}',
				select: 'campaignId',
				assignTo: 'campaignIds',
			},
		});
		expect(result.success).toBe(true);
	});

	it('rejects a chain prelude with invalid JSON', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			chain: {
				url: 'https://api.example.com/campaigns-for-metrics',
				method: 'POST',
				body: '{nope',
				select: 'campaignId',
				assignTo: 'campaignIds',
			},
		});
		expect(result.success).toBe(false);
	});

	it('accepts a scenario with a shared prelude and named concurrent steps', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			url: undefined,
			prelude: {
				url: 'https://api.example.com/campaigns-for-metrics',
				method: 'POST',
				body: '{}',
				select: 'campaignId',
				assignTo: 'campaignIds',
			},
			steps: [
				{
					name: 'table',
					url: 'https://api.example.com/aggregate',
					method: 'POST',
					body: '{"campaignIds":[],"timeseries":false}',
				},
				{
					name: 'timeseries',
					url: 'https://api.example.com/aggregate',
					method: 'POST',
					body: '{"campaignIds":[],"timeseries":true}',
				},
			],
		});
		expect(result.success).toBe(true);
	});

	it('rejects duplicate scenario step names', () => {
		const result = EndpointConfigSchema.safeParse({
			...validEndpoint,
			steps: [
				{ name: 'table', url: validEndpoint.url, method: 'POST' },
				{ name: 'TABLE', url: validEndpoint.url, method: 'POST' },
			],
		});
		expect(result.success).toBe(false);
	});
});

describe('TrafficConfigSchema', () => {
	it('accepts valid traffic configuration', () => {
		const result = TrafficConfigSchema.safeParse(validTraffic);
		expect(result.success).toBe(true);
	});

	it('rejects non-positive duration', () => {
		const result = TrafficConfigSchema.safeParse({
			...validTraffic,
			durationMs: 0,
		});
		expect(result.success).toBe(false);
	});
});

describe('GlobalCredentialsSchema', () => {
	it('requires both credential fields', () => {
		expect(GlobalCredentialsSchema.safeParse(validCredentials).success).toBe(true);
		expect(GlobalCredentialsSchema.safeParse({ iterableSession: 'only-session' }).success).toBe(
			false,
		);
	});
});

describe('RunConfigurationSchema', () => {
	it('bundles endpoints, traffic, and credentials', () => {
		const result = RunConfigurationSchema.safeParse({
			endpoints: [validEndpoint],
			traffic: validTraffic,
			credentials: validCredentials,
			iterableClient: 'rum-load-lab',
		});
		expect(result.success).toBe(true);
	});
});

describe('RunStartRequestSchema', () => {
	it('separates config from credentials', () => {
		const result = RunStartRequestSchema.safeParse({
			config: {
				endpoints: [validEndpoint],
				traffic: validTraffic,
				iterableClient: 'rum-load-lab',
			},
			credentials: validCredentials,
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.credentials).toEqual(validCredentials);
			expect(result.data.config.endpoints).toHaveLength(1);
		}
	});
});
