import type {
	CredentialPair,
	EndpointConfig,
	HttpHeader,
	HttpMethod,
	ScenarioStep,
} from '../types/domain';

const METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export type ImportResult<T> =
	{ ok: true; value: T; warnings: string[] } | { ok: false; error: string };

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
		: (asRecord(parsed)?.pairs ?? asRecord(parsed)?.credentials ?? asRecord(parsed)?.accounts);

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
			pickString(row, ['label', 'Account Name', 'accountName', 'name', 'ProjectName']) || undefined;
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

function parseChain(value: unknown): EndpointConfig['chain'] | undefined {
	const row = asRecord(value);
	if (!row) return undefined;
	const url = pickString(row, ['url', 'URL']);
	if (!url.startsWith('https://')) return undefined;
	const methodRaw = pickString(row, ['method', 'Method']).toUpperCase() || 'POST';
	const method = (METHODS.has(methodRaw as HttpMethod) ? methodRaw : 'POST') as HttpMethod;
	const select = pickString(row, ['select', 'from', 'extract']);
	const assignTo = pickString(row, ['assignTo', 'into', 'assign']);
	if (!select || !assignTo) return undefined;
	return {
		url,
		method,
		body: normalizeBody(method, row.body),
		select,
		assignTo,
	};
}

function parseScenarioSteps(value: unknown): { steps?: ScenarioStep[]; error?: string } {
	if (value === undefined) return {};
	if (!Array.isArray(value) || value.length === 0) {
		return { error: 'steps must be a non-empty array' };
	}
	const steps: ScenarioStep[] = [];
	const names = new Set<string>();
	for (const [index, item] of value.entries()) {
		const row = asRecord(item);
		if (!row) return { error: `step ${index + 1} must be an object` };
		const name = pickString(row, ['name']).trim();
		const url = pickString(row, ['url', 'URL']);
		const methodRaw = pickString(row, ['method', 'Method']).toUpperCase() || 'POST';
		const method = METHODS.has(methodRaw as HttpMethod) ? (methodRaw as HttpMethod) : null;
		if (!name) return { error: `step ${index + 1} needs a name` };
		if (names.has(name.toLowerCase())) return { error: `step name "${name}" is duplicated` };
		if (!url.startsWith('https://')) return { error: `step "${name}" needs an HTTPS URL` };
		if (!method) return { error: `step "${name}" has unknown method "${methodRaw}"` };
		names.add(name.toLowerCase());
		steps.push({
			name,
			url,
			method,
			body: normalizeBody(method, row.body),
			required: typeof row.required === 'boolean' ? row.required : true,
		});
	}
	return { steps };
}

/**
 * Mirrors the editor's validation so imported endpoints don't show a stale
 * "Invalid" badge before they've been opened + saved.
 */
function computeValidationStatus(endpoint: EndpointConfig): EndpointConfig['validation']['status'] {
	if (!endpoint.name.trim()) return 'invalid';
	if (!endpoint.steps?.length) {
		if (!endpoint.url.trim() || !/^https:\/\//i.test(endpoint.url)) return 'invalid';
		try {
			new URL(endpoint.url);
		} catch {
			return 'invalid';
		}
	}
	if (endpoint.method !== 'GET' && endpoint.body?.trim()) {
		try {
			JSON.parse(endpoint.body);
		} catch {
			return 'invalid';
		}
	}
	const chain = endpoint.chain;
	if (chain) {
		if (
			!chain.url.trim() ||
			!/^https:\/\//i.test(chain.url) ||
			!chain.select.trim() ||
			!chain.assignTo.trim()
		) {
			return 'invalid';
		}
		try {
			new URL(chain.url);
		} catch {
			return 'invalid';
		}
		if (chain.method !== 'GET' && chain.body?.trim()) {
			try {
				JSON.parse(chain.body);
			} catch {
				return 'invalid';
			}
		}
	}
	const prelude = endpoint.prelude;
	if (prelude) {
		if (
			!prelude.url.trim() ||
			!/^https:\/\//i.test(prelude.url) ||
			!prelude.select.trim() ||
			!prelude.assignTo.trim()
		) {
			return 'invalid';
		}
		if (prelude.method !== 'GET' && prelude.body?.trim()) {
			try {
				JSON.parse(prelude.body);
			} catch {
				return 'invalid';
			}
		}
	}
	for (const step of endpoint.steps ?? []) {
		if (!step.name.trim() || !step.url.startsWith('https://')) return 'invalid';
		if (step.method !== 'GET' && step.body?.trim()) {
			try {
				JSON.parse(step.body);
			} catch {
				return 'invalid';
			}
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
export function parseEndpointsJson(
	raw: string,
	options: { suiteGroup?: string } = {},
): ImportResult<EndpointConfig[]> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, error: 'Endpoints file must be valid JSON' };
	}

	const rows = Array.isArray(parsed)
		? parsed
		: (asRecord(parsed)?.endpoints ?? asRecord(parsed)?.items);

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
		const parsedScenario = parseScenarioSteps(row.steps);
		if (parsedScenario.error) {
			warnings.push(`Skipped ${name}: ${parsedScenario.error}`);
			continue;
		}
		const steps = parsedScenario.steps;
		const url = pickString(row, ['url', 'URL']) || steps?.[0]?.url || '';
		const methodRaw =
			pickString(row, ['method', 'Method']).toUpperCase() || steps?.[0]?.method || 'POST';
		const method = (METHODS.has(methodRaw as HttpMethod) ? methodRaw : 'POST') as HttpMethod;
		if (!METHODS.has(methodRaw as HttpMethod) && pickString(row, ['method', 'Method'])) {
			warnings.push(`${name}: unknown method "${methodRaw}", defaulting to POST`);
		}

		if (!url && !steps) {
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
		const body = steps ? undefined : normalizeBody(method, row.body);
		const headers = parseHeaders(row.headers ?? row.customHeaders);
		const chainSource = steps ? undefined : (row.chain ?? row.dependsOn ?? row.prelude);
		const chain = parseChain(chainSource);
		if (chainSource && !chain) {
			warnings.push(`${name}: ignored chain (need https url, select, and assignTo)`);
		}
		const preludeSource = steps ? (row.prelude ?? row.chain) : undefined;
		const prelude = parseChain(preludeSource);
		if (preludeSource && !prelude) {
			warnings.push(`Skipped ${name}: prelude needs https url, select, and assignTo`);
			continue;
		}

		const armSlug = pickString(row, ['armSlug', 'slug']) || undefined;
		const roleRaw = pickString(row, ['armRole', 'role']).toLowerCase();
		const armRole =
			roleRaw === 'control' || roleRaw === 'variant'
				? (roleRaw as EndpointConfig['armRole'])
				: undefined;
		const suiteGroup = pickString(row, ['suiteGroup', 'group']) || options.suiteGroup || undefined;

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
			chain,
			prelude,
			steps,
			armSlug,
			armRole,
			suiteGroup,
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

export interface EndpointImportFile {
	name: string;
	text: string;
}

export interface ImportedSuiteDefaults {
	schema: 'rum-load-lab/suite-manifest/v1';
	name?: string;
	roundCount: 1;
	dryRun: false;
	requestsPerHour: number;
	sameTargetMinGapMs: number;
}

export interface EndpointFileImport {
	endpoints: EndpointConfig[];
	suiteDefaults?: ImportedSuiteDefaults;
}

function parseSuiteDefaults(parsed: unknown): ImportResult<ImportedSuiteDefaults | undefined> {
	const root = asRecord(parsed);
	if (root?.$schema !== 'rum-load-lab/suite-manifest/v1') {
		return { ok: true, value: undefined, warnings: [] };
	}
	const suite = asRecord(root.suite);
	if (!suite) return { ok: false, error: 'Suite manifest needs a suite object' };
	if (
		suite.mode !== 'harvested' ||
		suite.roundCount !== 1 ||
		suite.dryRun !== false ||
		suite.maxConcurrentVisits !== 1 ||
		suite.visitOrder !== 'shuffled' ||
		suite.onTargetCooldownConflict !== 'choose-another-eligible-visit'
	) {
		return { ok: false, error: 'Suite manifest contains unsupported scheduling settings' };
	}
	const requestsPerHour = suite.requestsPerHour;
	const sameTargetMinGapMs = suite.sameTargetMinGapMs;
	if (typeof requestsPerHour !== 'number' || !Number.isFinite(requestsPerHour) || requestsPerHour <= 0) {
		return { ok: false, error: 'Suite requestsPerHour must be a positive number' };
	}
	if (
		typeof sameTargetMinGapMs !== 'number' ||
		!Number.isSafeInteger(sameTargetMinGapMs) ||
		sameTargetMinGapMs < 0
	) {
		return { ok: false, error: 'Suite sameTargetMinGapMs must be a non-negative integer' };
	}
	return {
		ok: true,
		value: {
			schema: 'rum-load-lab/suite-manifest/v1',
			name: typeof root.name === 'string' && root.name.trim() ? root.name.trim() : undefined,
			roundCount: 1,
			dryRun: false,
			requestsPerHour,
			sameTargetMinGapMs,
		},
		warnings: [],
	};
}

/** Parse one or more files, retaining file boundaries as suite groups. */
export function parseEndpointFiles(files: EndpointImportFile[]): ImportResult<EndpointFileImport> {
	if (files.length === 0) return { ok: false, error: 'Choose at least one endpoints file' };
	const endpoints: EndpointConfig[] = [];
	const warnings: string[] = [];
	let suiteDefaults: ImportedSuiteDefaults | undefined;
	for (const file of files) {
		let raw: unknown;
		try {
			raw = JSON.parse(file.text);
		} catch {
			return { ok: false, error: `${file.name}: Endpoints file must be valid JSON` };
		}
		const parsedDefaults = parseSuiteDefaults(raw);
		if (!parsedDefaults.ok) return { ok: false, error: `${file.name}: ${parsedDefaults.error}` };
		if (parsedDefaults.value) {
			if (suiteDefaults) {
				return { ok: false, error: 'Import only one suite manifest at a time' };
			}
			suiteDefaults = parsedDefaults.value;
		}
		const group =
			files.length > 1
				? file.name
						.replace(/\.json$/i, '')
						.trim()
						.slice(0, 80) || `group-${endpoints.length + 1}`
				: undefined;
		const parsed = parseEndpointsJson(file.text, { suiteGroup: group });
		if (!parsed.ok) return { ok: false, error: `${file.name}: ${parsed.error}` };
		endpoints.push(...parsed.value);
		warnings.push(...parsed.warnings.map((warning) => `${file.name}: ${warning}`));
	}
	return { ok: true, value: { endpoints, suiteDefaults }, warnings };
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
