import { describe, expect, it } from 'vitest';
import {
	DEFAULT_ITERABLE_CLIENT_VALUE,
	buildArmIterableClient,
	buildScenarioHopIterableClient,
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

	it('rejects values that Play will not copy onto iterable.client', () => {
		expect(validateIterableClientValue('has spaces')).not.toBeNull();
		expect(validateIterableClientValue('1starts-digit')).not.toBeNull();
		expect(validateIterableClientValue('a'.repeat(65))).not.toBeNull();
	});

	it('builds a slug-safe per-arm Iterable-Client', () => {
		expect(buildArmIterableClient('ab1c2', 'control')).toBe('rum-load-lab-ab1c2-control');
		expect(validateIterableClientValue(buildArmIterableClient('ab1c2', 'r1-grouped'))).toBeNull();
	});

	it('adds a slug-safe scenario hop to an arm client', () => {
		expect(
			buildScenarioHopIterableClient('rum-load-lab-ab1c2-control-today', 'Goal Current'),
		).toBe('rum-load-lab-ab1c2-control-today-goal-current');
		expect(() =>
			buildScenarioHopIterableClient(
				'rum-load-lab-abcd1234-' + 'a'.repeat(42),
				'timeseries',
			),
		).toThrow(/64 characters/i);
	});
});
