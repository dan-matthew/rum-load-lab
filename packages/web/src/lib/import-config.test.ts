import { describe, expect, it } from 'vitest';
import {
	parseCredentialPairsJson,
	parseEndpointsJson,
	withCredentialPairs,
} from './import-config';

describe('parseCredentialPairsJson', () => {
	it('parses harvest-style rows', () => {
		const result = parseCredentialPairsJson(
			JSON.stringify([
				{
					'Account Name': 'TaxSlayer',
					OrgId: '3273',
					ProjectName: 'TaxSlayer',
					ITERABLE_SESSION: 'sess-1',
					'XSRF-TOKEN': 'xsrf-1',
				},
				{
					'Account Name': 'Broken',
					OrgId: '1',
					ITERABLE_SESSION: '',
					'XSRF-TOKEN': '',
					Error: 'timeout',
				},
			]),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value).toHaveLength(1);
		expect(result.value[0]).toMatchObject({
			label: 'TaxSlayer',
			iterableSession: 'sess-1',
			xsrfToken: 'xsrf-1',
		});
		expect(result.warnings.some((w) => w.includes('timeout'))).toBe(true);
	});

	it('accepts wrapped { pairs: [...] }', () => {
		const result = parseCredentialPairsJson(
			JSON.stringify({
				pairs: [{ label: 'A', iterableSession: 's', xsrfToken: 'x' }],
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value).toHaveLength(1);
	});
});

describe('parseEndpointsJson', () => {
	it('parses endpoint templates', () => {
		const result = parseEndpointsJson(
			JSON.stringify([
				{
					name: 'Search',
					url: 'https://app.iterable.com/api/search',
					method: 'POST',
					body: { q: 'test' },
					weight: 2,
				},
			]),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value[0]).toMatchObject({
			name: 'Search',
			url: 'https://app.iterable.com/api/search',
			method: 'POST',
			weight: 2,
			enabled: true,
		});
		expect(result.value[0].body).toContain('"q"');
	});

	it('rejects non-https urls', () => {
		const result = parseEndpointsJson(
			JSON.stringify([{ name: 'Bad', url: 'http://example.com', method: 'GET' }]),
		);
		expect(result.ok).toBe(false);
	});
});

describe('withCredentialPairs', () => {
	it('copies pairs onto every endpoint with fresh ids', () => {
		const endpoints = parseEndpointsJson(
			JSON.stringify([
				{ name: 'A', url: 'https://example.com/a', method: 'GET' },
				{ name: 'B', url: 'https://example.com/b', method: 'GET' },
			]),
		);
		const pairs = parseCredentialPairsJson(
			JSON.stringify([{ label: 'Org', iterableSession: 's', xsrfToken: 'x' }]),
		);
		expect(endpoints.ok && pairs.ok).toBe(true);
		if (!endpoints.ok || !pairs.ok) return;

		const next = withCredentialPairs(endpoints.value, pairs.value);
		expect(next).toHaveLength(2);
		expect(next[0].credentialPairs?.[0].iterableSession).toBe('s');
		expect(next[1].credentialPairs?.[0].label).toBe('Org');
		expect(next[0].credentialPairs?.[0].id).not.toBe(next[1].credentialPairs?.[0].id);
	});
});
