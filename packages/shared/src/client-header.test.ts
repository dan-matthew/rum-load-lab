import { describe, expect, it } from 'vitest';
import {
	DEFAULT_ITERABLE_CLIENT_VALUE,
	isIterableClientHeader,
	validateIterableClientValue,
} from './client-header.js';

describe('client header', () => {
	it('detects Iterable-Client header names case-insensitively', () => {
		expect(isIterableClientHeader('Iterable-Client')).toBe(true);
		expect(isIterableClientHeader('iterable-client')).toBe(true);
		expect(isIterableClientHeader('Accept')).toBe(false);
	});

	it('requires a non-empty client value', () => {
		expect(validateIterableClientValue('')).toMatch(/required/i);
		expect(validateIterableClientValue('   ')).toMatch(/required/i);
		expect(validateIterableClientValue(DEFAULT_ITERABLE_CLIENT_VALUE)).toBeNull();
	});
});
