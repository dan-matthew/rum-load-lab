import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets } from './redact.js';

describe('redactSecrets', () => {
	it('redacts iterable session cookie values', () => {
		const input = 'Cookie: ITERABLE_SESSION=super-secret; Path=/';
		expect(redactSecrets(input)).not.toContain('super-secret');
		expect(redactSecrets(input)).toContain(REDACTED);
	});

	it('redacts xsrf token values', () => {
		const input = 'x-xsrf-token: abc123';
		expect(redactSecrets(input)).not.toContain('abc123');
	});

	it('redacts credential object fields', () => {
		const redacted = redactSecrets({
			iterableSession: 'secret-session',
			xsrfToken: 'secret-xsrf',
		});
		expect(redacted.iterableSession).toBe(REDACTED);
		expect(redacted.xsrfToken).toBe(REDACTED);
	});

	it('redacts sensitive patterns in error messages', () => {
		const message = 'Failed with ITERABLE_SESSION=leaked-value';
		expect(redactSecrets(message)).not.toContain('leaked-value');
	});
});
