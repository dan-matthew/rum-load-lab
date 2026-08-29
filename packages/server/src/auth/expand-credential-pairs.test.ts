import { describe, expect, it } from 'vitest';
import {
	expandCredentialPairs,
	endpointHasCredentialPairs,
} from '../auth/expand-credential-pairs.js';
import type { EndpointConfig } from '../types.js';

const base: EndpointConfig = {
	id: 'ep-1',
	name: 'Campaigns',
	url: 'https://app.iterable.com/api/campaigns',
	method: 'GET',
	headers: [],
	weight: 6,
	enabled: true,
	validation: { status: 'valid', issues: [] },
};

describe('expandCredentialPairs', () => {
	it('leaves endpoints without pairs unchanged', () => {
		const result = expandCredentialPairs([base]);
		expect(result).toHaveLength(1);
		expect(result[0]?.id).toBe('ep-1');
		expect(result[0]?.weight).toBe(6);
	});

	it('expands complete pairs into separate endpoints with split weight', () => {
		const result = expandCredentialPairs([
			{
				...base,
				credentialPairs: [
					{
						id: 'a',
						label: 'Insider',
						iterableSession: 'session-a',
						xsrfToken: 'xsrf-a',
					},
					{
						id: 'b',
						label: 'Tado',
						iterableSession: 'session-b',
						xsrfToken: 'xsrf-b',
					},
				],
			},
		]);

		expect(result).toHaveLength(2);
		expect(result[0]).toMatchObject({
			id: 'ep-1::a',
			name: 'Campaigns · Insider',
			weight: 3,
			iterableSessionOverride: 'session-a',
			xsrfOverride: 'xsrf-a',
		});
		expect(result[1]).toMatchObject({
			id: 'ep-1::b',
			name: 'Campaigns · Tado',
			weight: 3,
			iterableSessionOverride: 'session-b',
			xsrfOverride: 'xsrf-b',
		});
		expect(result.every((endpoint) => endpoint.credentialPairs === undefined)).toBe(true);
	});

	it('ignores incomplete pairs', () => {
		const result = expandCredentialPairs([
			{
				...base,
				credentialPairs: [
					{ id: 'a', iterableSession: 'session-a', xsrfToken: 'xsrf-a' },
					{ id: 'b', iterableSession: '', xsrfToken: 'xsrf-b' },
				],
			},
		]);
		expect(result).toHaveLength(1);
		expect(result[0]?.id).toBe('ep-1::a');
		expect(result[0]?.weight).toBe(6);
	});
});

describe('endpointHasCredentialPairs', () => {
	it('requires at least one complete pair', () => {
		expect(endpointHasCredentialPairs(base)).toBe(false);
		expect(
			endpointHasCredentialPairs({
				...base,
				credentialPairs: [{ id: 'a', iterableSession: 's', xsrfToken: '' }],
			}),
		).toBe(false);
		expect(
			endpointHasCredentialPairs({
				...base,
				credentialPairs: [{ id: 'a', iterableSession: 's', xsrfToken: 'x' }],
			}),
		).toBe(true);
	});
});
