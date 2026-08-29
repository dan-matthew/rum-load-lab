import { describe, expect, it } from 'vitest';
import {
	parseCredentialPairsJson,
	parseEndpointFiles,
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

	it('parses a chained prelude on an endpoint', () => {
		const result = parseEndpointsJson(
			JSON.stringify([
				{
					name: 'Health table',
					url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
					method: 'POST',
					body: { campaignIds: [], timeseries: false },
					chain: {
						url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
						method: 'POST',
						body: { includeNoMetrics: false },
						select: 'campaignId',
						assignTo: 'campaignIds',
					},
				},
			]),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value[0].chain).toMatchObject({
			url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
			select: 'campaignId',
			assignTo: 'campaignIds',
		});
		expect(result.value[0].chain?.body).toContain('includeNoMetrics');
	});

	it('parses experiment arm slug and role', () => {
		const result = parseEndpointsJson(
			JSON.stringify([
				{
					name: 'Control',
					url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
					method: 'POST',
					slug: 'control',
					role: 'control',
				},
			]),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value[0].armSlug).toBe('control');
		expect(result.value[0].armRole).toBe('control');
	});

	it('parses a scenario arm with shared prelude and concurrent named steps', () => {
		const result = parseEndpointsJson(
			JSON.stringify([
				{
					name: 'Control health scenario',
					slug: 'control',
					role: 'control',
					prelude: {
						url: 'https://boss.prd-itbl.co/analyticsv2/campaigns-for-metrics',
						method: 'POST',
						body: { includeNoMetrics: false },
						select: 'campaignId',
						assignTo: 'campaignIds',
					},
					steps: [
						{
							name: 'table',
							url: 'https://boss.prd-itbl.co/analyticsv2/aggregate-highlevel-metrics',
							method: 'POST',
							body: { campaignIds: [], timeseries: false },
						},
						{
							name: 'timeseries',
							url: 'https://boss.prd-itbl.co/analyticsv2/aggregate-highlevel-metrics',
							method: 'POST',
							body: { campaignIds: [], timeseries: true },
						},
					],
				},
			]),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value[0]).toMatchObject({
			armSlug: 'control',
			armRole: 'control',
			url: 'https://boss.prd-itbl.co/analyticsv2/aggregate-highlevel-metrics',
		});
		expect(result.value[0].prelude?.body).toContain('includeNoMetrics');
		expect(result.value[0].steps?.map((step) => step.name)).toEqual(['table', 'timeseries']);
		expect(result.value[0].steps?.[0]?.body).toContain('"campaignIds"');
	});

	it('rejects non-https urls', () => {
		const result = parseEndpointsJson(
			JSON.stringify([{ name: 'Bad', url: 'http://example.com', method: 'GET' }]),
		);
		expect(result.ok).toBe(false);
	});
});

describe('parseEndpointFiles', () => {
	it('merges files and uses each filename as a suite group', () => {
		const fixture = (group: string) =>
			JSON.stringify(
				['control', 'time-first', 'candidate-prune', 'grouped', 'combined'].map((name, index) => ({
					name,
					slug: `${name}-${group}`,
					role: index === 0 ? 'control' : 'variant',
					url: `https://example.com/${group}/${name}`,
					method: 'POST',
				})),
			);
		const groups = ['today', '3d', '7d', '30d'];
		const result = parseEndpointFiles(
			groups.map((group) => ({ name: `health-${group}.json`, text: fixture(group) })),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.endpoints).toHaveLength(20);
		expect(new Set(result.value.endpoints.map((endpoint) => endpoint.suiteGroup))).toEqual(
			new Set(groups.map((group) => `health-${group}`)),
		);
	});

	it('loads v1 suite defaults while retaining manifest endpoint groups', () => {
		const result = parseEndpointFiles([
			{
				name: 'suite.json',
				text: JSON.stringify({
					$schema: 'rum-load-lab/suite-manifest/v1',
					name: 'Isolated suite',
					suite: {
						mode: 'harvested',
						roundCount: 1,
						dryRun: false,
						requestsPerHour: 116,
						visitOrder: 'shuffled',
						maxConcurrentVisits: 1,
						sameTargetMinGapMs: 3_600_000,
						onTargetCooldownConflict: 'choose-another-eligible-visit',
					},
					endpoints: [
						{
							name: 'Control',
							slug: 'control',
							role: 'control',
							suiteGroup: 'control-today',
							url: 'https://example.com/control',
							method: 'POST',
						},
					],
					unknownFutureKey: true,
				}),
			},
		]);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.endpoints[0]?.suiteGroup).toBe('control-today');
		expect(result.value.suiteDefaults).toEqual({
			schema: 'rum-load-lab/suite-manifest/v1',
			name: 'Isolated suite',
			roundCount: 1,
			dryRun: false,
			requestsPerHour: 116,
			sameTargetMinGapMs: 3_600_000,
		});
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
