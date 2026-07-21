import { describe, expect, it } from 'vitest';

import { REDACTED, redactSecrets } from './redact.js';

describe('redactSecrets', () => {
	it('redacts sensitive object keys', () => {
		const input = {
			name: 'campaigns',
			iterableSession: 'super-secret-session',
			authorization: 'Bearer abc.def.ghi',
			nested: {
				xsrfToken: 'token-value',
				safe: 'visible',
			},
		};

		const result = redactSecrets(input);

		expect(result).toEqual({
			name: 'campaigns',
			iterableSession: REDACTED,
			authorization: REDACTED,
			nested: {
				xsrfToken: REDACTED,
				safe: 'visible',
			},
		});
	});

	it('redacts sensitive patterns in strings', () => {
		const input =
			'Cookie: ITERABLE_SESSION=fake-session-value; Authorization: Bearer eyJ.fake.token';
		const result = redactSecrets(input);

		expect(result).toContain(REDACTED);
		expect(result).not.toContain('fake-session-value');
		expect(result).not.toContain('eyJ.fake.token');
	});

	it('preserves non-sensitive values', () => {
		const input = {
			url: 'https://api.example.com/campaigns',
			method: 'GET',
			count: 42,
		};

		expect(redactSecrets(input)).toEqual(input);
	});

	it('handles arrays of objects', () => {
		const input = [
			{ header: 'X-Custom', value: 'ok' },
			{ cookie: 'session=abc', value: 'nope' },
		];

		const result = redactSecrets(input);
		expect(result[1]).toEqual({ cookie: REDACTED, value: 'nope' });
	});
});
