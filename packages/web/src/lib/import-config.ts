import type { CredentialPair, EndpointConfig, HttpHeader, HttpMethod } from '../types/domain';

const METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export type ImportResult<T> =
	| { ok: true; value: T; warnings: string[] }
	| { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function pickString(row: Record<string, unknown>, keys: string[]): string {
	for (const key of keys) {
		const value = row[key];
		if (typeof value === 'string' && value.trim()) return value.trim();
		if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	}
	return '';
}

function createId(): string {
	return crypto.randomUUID();
}

/**
 * Accepts a JSON array of account credential pairs.
 * Flexible keys so harvest output and hand-authored files both work.
 */
export function parseCredentialPairsJson(raw: string): ImportResult<CredentialPair[]> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, error: 'Credentials file must be valid JSON' };
	}

	const rows = Array.isArray(parsed)
		? parsed
		: asRecord(parsed)?.pairs ?? asRecord(parsed)?.credentials ?? asRecord(parsed)?.accounts;

	if (!Array.isArray(rows)) {
		return {
			ok: false,
			error: 'Credentials file must be a JSON array (or { pairs: [...] })',
		};
	}

	const warnings: string[] = [];
	const pairs: CredentialPair[] = [];

	for (const [index, item] of rows.entries()) {
		const row = asRecord(item);
		if (!row) {
			warnings.push(`Skipped row ${index + 1}: not an object`);
			continue;
		}

		const iterableSession = pickString(row, [
			'iterableSession',
			'ITERABLE_SESSION',
			'session',
			'sessionCookie',
		]);
		const xsrfToken = pickString(row, [
			'xsrfToken',
			'XSRF-TOKEN',
			'xsrf',
			'X-XSRF-TOKEN',
			'defaultXsrfToken',
		]);
		const label =
			pickString(row, ['label', 'Account Name', 'accountName', 'name', 'ProjectName']) ||
			undefined;
		const orgId = pickString(row, ['orgId', 'OrgId']);
		const projectName = pickString(row, ['projectName', 'ProjectName', 'Project']);
		const error = pickString(row, ['Error', 'error']);

		if (error) {
			warnings.push(`Skipped ${label || orgId || `row ${index + 1}`}: ${error}`);
			continue;
		}
		if (!iterableSession || !xsrfToken) {
			warnings.push(`Skipped ${label || orgId || `row ${index + 1}`}: missing session or XSRF`);
			continue;
		}

		const displayLabel =
			label ||
			[orgId && `org ${orgId}`, projectName].filter(Boolean).join(' · ') ||
			`account ${pairs.length + 1}`;

		pairs.push({
			id: createId(),
			label: displayLabel,
			iterableSession,
			xsrfToken,
		});
	}

	if (!pairs.length) {
		return { ok: false, error: 'No complete credential pairs found in file' };
	}

	return { ok: true, value: pairs, warnings };
}

function parseHeaders(value: unknown): HttpHeader[] {
	if (!Array.isArray(value)) return [];
	const headers: HttpHeader[] = [];
	for (const item of value) {
		const row = asRecord(item);
		if (!row) continue;
		const name = pickString(row, ['name', 'key']);
		const headerValue = pickString(row, ['value']);
		if (!name) continue;
		headers.push({ id: createId(), name, value: headerValue });
	}
	return headers;
}

function normalizeBody(method: HttpMethod, body: unknown): string | undefined {
	if (method === 'GET') return undefined;
	if (typeof body === 'string') return body;
	if (body === undefined || body === null) return undefined;
	return JSON.stringify(body, null, 2);
}

/**
 * Mirrors the editor's validation so imported endpoints don't show a stale
 * "Invalid" badge before they've been opened + saved.
 */
function computeValidationStatus(
	endpoint: EndpointConfig,
): EndpointConfig['validation']['status'] {
	if (!endpoint.name.trim()) return 'invalid';
	if (!endpoint.url.trim() || !/^https:\/\//i.test(endpoint.url)) return 'invalid';
	try {
		new URL(endpoint.url);
	} catch {
		return 'invalid';
	}
	if (endpoint.method !== 'GET' && endpoint.body?.trim()) {
		try {
			JSON.parse(endpoint.body);
		} catch {
			return 'invalid';
		}
	}
	const pairs = endpoint.credentialPairs ?? [];
	if (pairs.some((pair) => !pair.iterableSession.trim() || !pair.xsrfToken.trim())) {
		return 'invalid';
	}
	return 'valid';
}

/**
 * Accepts a JSON array of endpoint templates (ids optional; generated if missing).
 */
export function parseEndpointsJson(raw: string): ImportResult<EndpointConfig[]> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, error: 'Endpoints file must be valid JSON' };
	}

	const rows = Array.isArray(parsed)
		? parsed
		: asRecord(parsed)?.endpoints ?? asRecord(parsed)?.items;

	if (!Array.isArray(rows)) {
		return {
			ok: false,
			error: 'Endpoints file must be a JSON array (or { endpoints: [...] })',
		};
	}

	const warnings: string[] = [];
	const endpoints: EndpointConfig[] = [];

	for (const [index, item] of rows.entries()) {
		const row = asRecord(item);
		if (!row) {
			warnings.push(`Skipped row ${index + 1}: not an object`);
			continue;
		}

		const name = pickString(row, ['name', 'Name']) || `Endpoint ${index + 1}`;
		const url = pickString(row, ['url', 'URL']);
		const methodRaw = pickString(row, ['method', 'Method']).toUpperCase() || 'POST';
		const method = (METHODS.has(methodRaw as HttpMethod) ? methodRaw : 'POST') as HttpMethod;
		if (!METHODS.has(methodRaw as HttpMethod) && pickString(row, ['method', 'Method'])) {
			warnings.push(`${name}: unknown method "${methodRaw}", defaulting to POST`);
		}

		if (!url) {
			warnings.push(`Skipped ${name}: missing url`);
			continue;
		}
		if (!url.startsWith('https://')) {
			warnings.push(`Skipped ${name}: URL must use HTTPS`);
			continue;
		}

		const weightRaw = row.weight;
		const weight =
			typeof weightRaw === 'number' && weightRaw > 0
				? weightRaw
				: typeof weightRaw === 'string' && Number(weightRaw) > 0
					? Number(weightRaw)
					: 1;

		const enabled = typeof row.enabled === 'boolean' ? row.enabled : true;
		const body = normalizeBody(method, row.body);
		const headers = parseHeaders(row.headers ?? row.customHeaders);

		let credentialPairs: CredentialPair[] | undefined;
		if (Array.isArray(row.credentialPairs)) {
			const nested = parseCredentialPairsJson(JSON.stringify(row.credentialPairs));
			if (nested.ok) credentialPairs = nested.value;
			else warnings.push(`${name}: ignored credentialPairs (${nested.error})`);
		}

		const endpoint: EndpointConfig = {
			id: pickString(row, ['id']) || createId(),
			name,
			url,
			method,
			body,
			headers,
			weight,
			enabled,
			credentialPairs,
			validation: { status: 'invalid', issues: [] },
		};
		endpoint.validation = { status: computeValidationStatus(endpoint), issues: [] };
		endpoints.push(endpoint);
	}

	if (!endpoints.length) {
		return { ok: false, error: 'No valid endpoints found in file' };
	}

	return { ok: true, value: endpoints, warnings };
}

/** Attach (replace) credential pairs on every endpoint. */
export function withCredentialPairs(
	endpoints: EndpointConfig[],
	pairs: CredentialPair[],
): EndpointConfig[] {
	return endpoints.map((endpoint) => {
		const next: EndpointConfig = {
			...endpoint,
			credentialPairs: pairs.map((pair) => ({ ...pair, id: createId() })),
		};
		return { ...next, validation: { status: computeValidationStatus(next), issues: [] } };
	});
}
