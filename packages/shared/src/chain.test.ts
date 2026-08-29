import { describe, expect, it } from 'vitest';
import { assignJsonField, extractJsonField, extractSelectedValue } from './chain.js';

describe('extractJsonField', () => {
	it('collects a field from an array of objects', () => {
		const payload = [
			{ campaignId: 1, campaignName: 'A' },
			{ campaignId: 2, campaignName: 'B' },
		];
		expect(extractJsonField(payload, 'campaignId')).toEqual([1, 2]);
	});

	it('reads a nested path on an object', () => {
		expect(extractJsonField({ data: { ids: [9, 8] } }, 'data.ids')).toEqual([9, 8]);
	});

	it('returns a singleton when the path is a scalar', () => {
		expect(extractJsonField({ campaignId: 42 }, 'campaignId')).toEqual([42]);
	});

	it('returns empty when the field is missing', () => {
		expect(extractJsonField([{ name: 'x' }], 'campaignId')).toEqual([]);
	});
});

describe('extractSelectedValue', () => {
	it('reads a spaced metric key via JSONPath', () => {
		const payload = [{ 'Total Sent': { value: 1397 } }, { 'Click Rate': { value: 0 } }];
		expect(extractSelectedValue(payload, '$[0]["Total Sent"].value')).toBe(1397);
	});
});

describe('assignJsonField', () => {
	it('writes extracted values onto a body field', () => {
		const next = assignJsonField('{"campaignIds":[],"timeseries":false}', 'campaignIds', [1, 2]);
		expect(JSON.parse(next)).toEqual({ campaignIds: [1, 2], timeseries: false });
	});

	it('creates nested objects when assignTo is dotted', () => {
		const next = assignJsonField('{}', 'filters.campaignIds', [3]);
		expect(JSON.parse(next)).toEqual({ filters: { campaignIds: [3] } });
	});
});
