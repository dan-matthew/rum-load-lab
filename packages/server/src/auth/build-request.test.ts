import { describe, expect, it } from 'vitest';
import { buildRequestAuth } from '../auth/build-request.js';
import type { EndpointConfig } from '../types.js';

const endpoint: EndpointConfig = {
	id: 'e1',
	name: 'Test',
	url: 'https://app.iterable.com/api/test',
	method: 'GET',
	headers: [],
	weight: 1,
	enabled: true,
	validation: { status: 'valid', issues: [] },
};

describe('buildRequestAuth', () => {
	it('builds cookie and xsrf header from credentials', () => {
		const auth = buildRequestAuth(
			{ iterableSession: 'session-value', xsrfToken: 'token-value' },
			endpoint,
		);

		expect(auth.cookie).toBe('ITERABLE_SESSION=session-value; XSRF-TOKEN=token-value');
		expect(auth.xsrfToken).toBe('token-value');
	});

	it('uses endpoint xsrf override when provided', () => {
		const auth = buildRequestAuth(
			{ iterableSession: 'session-value', xsrfToken: 'default-token' },
			{ ...endpoint, xsrfOverride: 'override-token' },
		);

		expect(auth.xsrfToken).toBe('override-token');
		expect(auth.cookie).toContain('XSRF-TOKEN=override-token');
	});

	it('uses endpoint session override when provided', () => {
		const auth = buildRequestAuth(
			{ iterableSession: 'default-session', xsrfToken: 'default-token' },
			{
				...endpoint,
				iterableSessionOverride: 'pair-session',
				xsrfOverride: 'pair-xsrf',
			},
		);

		expect(auth.cookie).toBe('ITERABLE_SESSION=pair-session; XSRF-TOKEN=pair-xsrf');
		expect(auth.xsrfToken).toBe('pair-xsrf');
	});

	it('throws when session is missing', () => {
		expect(() => buildRequestAuth({ iterableSession: '', xsrfToken: 'token' }, endpoint)).toThrow(
			/ITERABLE_SESSION/,
		);
	});

	it('throws when xsrf token is missing', () => {
		expect(() => buildRequestAuth({ iterableSession: 'session', xsrfToken: '' }, endpoint)).toThrow(
			/XSRF token/,
		);
	});
});
