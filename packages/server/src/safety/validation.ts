import { findProtectedHeaders } from './headers.js';
import {
	ITERABLE_CLIENT_HEADER,
	isIterableClientHeader,
	validateIterableClientValue,
} from '@rum-load-lab/shared';
import {
	endpointHasCredentialPairs,
	isCompleteCredentialPair,
} from '../auth/expand-credential-pairs.js';
import type {
	EndpointConfig,
	RunConfig,
	SessionCredentials,
	TrafficConfig,
	ValidationIssue,
} from '../types.js';

export function isHostnameAllowed(hostname: string, allowedHostnames: string[]): boolean {
	return allowedHostnames.includes(hostname.toLowerCase());
}

export function validateUrl(url: string, allowedHostnames: string[]): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== 'https:') {
			issues.push({
				path: 'url',
				message: 'Only HTTPS URLs are allowed',
				severity: 'error',
			});
		}
		if (!isHostnameAllowed(parsed.hostname, allowedHostnames)) {
			issues.push({
				path: 'url',
				message: `Hostname "${parsed.hostname}" is not in the allowlist`,
				severity: 'error',
			});
		}
	} catch {
		issues.push({ path: 'url', message: 'Enter a valid URL', severity: 'error' });
	}
	return issues;
}

export function validateEndpointJsonBody(endpoint: EndpointConfig): ValidationIssue[] {
	if (endpoint.method === 'GET' || !endpoint.body?.trim()) return [];
	try {
		JSON.parse(endpoint.body);
		return [];
	} catch {
		return [{ path: 'body', message: 'Request body must be valid JSON', severity: 'error' }];
	}
}

export function validateChain(endpoint: EndpointConfig, allowedHostnames: string[]): ValidationIssue[] {
	const chain = endpoint.chain;
	if (!chain) return [];

	const issues: ValidationIssue[] = [];
	issues.push(
		...validateUrl(chain.url, allowedHostnames).map((issue) => ({
			...issue,
			path: `chain.${issue.path === 'url' ? 'url' : issue.path}`,
		})),
	);
	if (!chain.select.trim()) {
		issues.push({
			path: 'chain.select',
			message: 'Chain select field is required',
			severity: 'error',
		});
	}
	if (!chain.assignTo.trim()) {
		issues.push({
			path: 'chain.assignTo',
			message: 'Chain assignTo field is required',
			severity: 'error',
		});
	}
	if (chain.method === 'GET' && chain.body?.trim()) {
		issues.push({
			path: 'chain.body',
			message: 'GET chain requests must not include a body',
			severity: 'error',
		});
	} else if (chain.method !== 'GET' && chain.body?.trim()) {
		try {
			JSON.parse(chain.body);
		} catch {
			issues.push({
				path: 'chain.body',
				message: 'Chain body must be valid JSON',
				severity: 'error',
			});
		}
	}
	return issues;
}

export function validateScenario(
	endpoint: EndpointConfig,
	allowedHostnames: string[],
): ValidationIssue[] {
	const steps = endpoint.steps;
	if (!steps) {
		if (endpoint.prelude) {
			return [{
				path: 'prelude',
				message: 'Prelude is only valid when scenario steps are configured',
				severity: 'error',
			}];
		}
		return [];
	}
	const issues: ValidationIssue[] = [];
	if (steps.length === 0) {
		issues.push({
			path: 'steps',
			message: 'At least one scenario step is required',
			severity: 'error',
		});
	}
	if (endpoint.chain) {
		issues.push({
			path: 'chain',
			message: 'Scenario endpoints use prelude instead of chain',
			severity: 'error',
		});
	}
	const names = new Set<string>();
	for (const [index, step] of steps.entries()) {
		const name = step.name.trim().toLowerCase();
		if (!name) {
			issues.push({
				path: `steps.${index}.name`,
				message: 'Scenario step name is required',
				severity: 'error',
			});
		} else if (names.has(name)) {
			issues.push({
				path: `steps.${index}.name`,
				message: 'Scenario step names must be unique',
				severity: 'error',
			});
		}
		names.add(name);
		issues.push(
			...validateUrl(step.url, allowedHostnames).map((issue) => ({
				...issue,
				path: `steps.${index}.${issue.path}`,
			})),
		);
		if (step.method === 'GET' && step.body?.trim()) {
			issues.push({
				path: `steps.${index}.body`,
				message: 'GET scenario steps must not include a body',
				severity: 'error',
			});
		} else if (step.method !== 'GET' && step.body?.trim()) {
			try {
				JSON.parse(step.body);
			} catch {
				issues.push({
					path: `steps.${index}.body`,
					message: 'Scenario step body must be valid JSON',
					severity: 'error',
				});
			}
		}
	}
	if (endpoint.prelude) {
		const synthetic = { ...endpoint, chain: endpoint.prelude, prelude: undefined };
		issues.push(
			...validateChain(synthetic, allowedHostnames).map((issue) => ({
				...issue,
				path: issue.path.replace(/^chain/, 'prelude'),
			})),
		);
	}
	return issues;
}

export function validateCredentialPairs(endpoint: EndpointConfig): ValidationIssue[] {
	const pairs = endpoint.credentialPairs ?? [];
	if (pairs.length === 0) return [];

	const issues: ValidationIssue[] = [];
	for (const [index, pair] of pairs.entries()) {
		if (!pair.iterableSession.trim()) {
			issues.push({
				path: `credentialPairs.${index}.iterableSession`,
				message: 'Iterable session is required for each account pair',
				severity: 'error',
			});
		}
		if (!pair.xsrfToken.trim()) {
			issues.push({
				path: `credentialPairs.${index}.xsrfToken`,
				message: 'XSRF token is required for each account pair',
				severity: 'error',
			});
		}
	}

	if (!pairs.some(isCompleteCredentialPair)) {
		issues.push({
			path: 'credentialPairs',
			message: 'Add at least one complete session + XSRF pair, or remove empty rows',
			severity: 'error',
		});
	}

	return issues;
}

export function validateRunConfig(
	config: RunConfig,
	options: { allowedHostnames: string[]; maxRequestsPerHour: number },
	credentials?: SessionCredentials,
): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	const enabled = config.endpoints.filter((endpoint) => endpoint.enabled);

	if (!enabled.length) {
		issues.push({
			path: 'endpoints',
			message: 'Enable at least one endpoint before starting a run',
			severity: 'error',
		});
	}

	const needsGlobalSession = enabled.some((endpoint) => !endpointHasCredentialPairs(endpoint));
	if (credentials && needsGlobalSession && !credentials.iterableSession.trim()) {
		issues.push({
			path: 'credentials.iterableSession',
			message:
				'Iterable session is required unless every enabled endpoint has account credential pairs',
			severity: 'error',
		});
	}

	const needsDefaultXsrf = enabled.some((endpoint) => !endpointHasCredentialPairs(endpoint));
	if (credentials && needsDefaultXsrf && !credentials.xsrfToken.trim()) {
		issues.push({
			path: 'credentials.xsrfToken',
			message:
				'Default XSRF token is required unless every enabled endpoint has account credential pairs',
			severity: 'error',
		});
	}

	if (config.traffic.totalRequests < 1) {
		issues.push({
			path: 'traffic.totalRequests',
			message: 'Schedule at least one request',
			severity: 'error',
		});
	}

	const bounds = getRequestBounds(config.traffic.durationSeconds, options.maxRequestsPerHour);
	if (config.traffic.totalRequests > bounds.maxTotal) {
		issues.push({
			path: 'traffic.totalRequests',
			message: `At most ${bounds.maxTotal} requests are allowed for a ${config.traffic.durationSeconds}s run (500/hr server cap)`,
			severity: 'error',
		});
	}

	if (config.traffic.totalRequests < bounds.minTotal) {
		issues.push({
			path: 'traffic.totalRequests',
			message: 'At least one request is required',
			severity: 'error',
		});
	}

	const impliedRate = impliedRequestsPerHour(
		config.traffic.totalRequests,
		config.traffic.durationSeconds,
	);
	if (impliedRate > options.maxRequestsPerHour) {
		issues.push({
			path: 'traffic.totalRequests',
			message: `Implied rate (${Math.round(impliedRate)} req/hr) exceeds the server maximum of ${options.maxRequestsPerHour} req/hr`,
			severity: 'error',
		});
	}

	const clientIssue = validateIterableClientValue(config.iterableClient ?? '');
	if (clientIssue) {
		issues.push({
			path: 'iterableClient',
			message: clientIssue,
			severity: 'error',
		});
	}

	for (const endpoint of config.endpoints) {
		if (endpoint.steps) {
			issues.push({
				path: `endpoints.${endpoint.id}.steps`,
				message: 'Scenario endpoints can only run as experiment arms',
				severity: 'error',
			});
			continue;
		}
		issues.push(
			...validateUrl(endpoint.url, options.allowedHostnames).map((issue) => ({
				...issue,
				path: `endpoints.${endpoint.id}.${issue.path}`,
			})),
		);
		issues.push(
			...validateEndpointJsonBody(endpoint).map((issue) => ({
				...issue,
				path: `endpoints.${endpoint.id}.${issue.path}`,
			})),
		);
		issues.push(
			...validateChain(endpoint, options.allowedHostnames).map((issue) => ({
				...issue,
				path: `endpoints.${endpoint.id}.${issue.path}`,
			})),
		);
		issues.push(
			...validateCredentialPairs(endpoint).map((issue) => ({
				...issue,
				path: `endpoints.${endpoint.id}.${issue.path}`,
			})),
		);
		for (const header of endpoint.headers) {
			if (isIterableClientHeader(header.name)) {
				issues.push({
					path: `endpoints.${endpoint.id}.headers`,
					message: `${ITERABLE_CLIENT_HEADER} is managed globally and cannot be set per endpoint`,
					severity: 'error',
				});
			}
		}
		for (const header of findProtectedHeaders(endpoint.headers)) {
			issues.push({
				path: `endpoints.${endpoint.id}.headers`,
				message: `Header "${header}" cannot be overridden`,
				severity: 'error',
			});
		}
		if (endpoint.weight <= 0) {
			issues.push({
				path: `endpoints.${endpoint.id}.weight`,
				message: 'Weight must be greater than zero',
				severity: 'error',
			});
		}
	}

	return issues;
}

export function getRequestBounds(
	durationSeconds: number,
	maxRequestsPerHour: number,
): { minTotal: number; maxTotal: number } {
	const maxTotal = Math.max(1, Math.floor((durationSeconds / 3600) * maxRequestsPerHour));
	return { minTotal: 1, maxTotal };
}

export function clampTotalRequests(
	totalRequests: number,
	durationSeconds: number,
	maxRequestsPerHour: number,
): number {
	const { minTotal, maxTotal } = getRequestBounds(durationSeconds, maxRequestsPerHour);
	return Math.min(maxTotal, Math.max(minTotal, Math.round(totalRequests)));
}

export function impliedRequestsPerHour(totalRequests: number, durationSeconds: number): number {
	if (durationSeconds <= 0) return 0;
	return (totalRequests / durationSeconds) * 3600;
}

export function applyTrafficLimits(
	traffic: TrafficConfig,
	maxRequestsPerHour: number,
): TrafficConfig {
	return {
		...traffic,
		totalRequests: clampTotalRequests(
			traffic.totalRequests,
			traffic.durationSeconds,
			maxRequestsPerHour,
		),
		maxInFlight: Math.min(traffic.maxInFlight, 5),
	};
}

/** @deprecated Use applyTrafficLimits */
export function applyRateCap(traffic: TrafficConfig, maxRequestsPerHour: number): TrafficConfig {
	return applyTrafficLimits(traffic, maxRequestsPerHour);
}

export function computeTotalRequests(traffic: TrafficConfig, maxRequestsPerHour: number): number {
	return clampTotalRequests(traffic.totalRequests, traffic.durationSeconds, maxRequestsPerHour);
}

export function normalizeEndpointWeights(endpoints: EndpointConfig[]): EndpointConfig[] {
	const enabled = endpoints.filter((endpoint) => endpoint.enabled);
	const totalWeight = enabled.reduce((sum, endpoint) => sum + Math.max(0, endpoint.weight), 0);

	if (totalWeight <= 0) {
		return endpoints.map((endpoint) => ({ ...endpoint }));
	}

	return endpoints.map((endpoint) => {
		if (!endpoint.enabled) {
			return { ...endpoint };
		}
		return {
			...endpoint,
			weight: Math.max(0, endpoint.weight) / totalWeight,
		};
	});
}

export function selectWeightedEndpoint(
	endpoints: EndpointConfig[],
	random = Math.random,
): EndpointConfig {
	const enabled = endpoints.filter((endpoint) => endpoint.enabled && endpoint.weight > 0);
	if (!enabled.length) {
		throw new Error('No enabled endpoints available for selection');
	}
	const total = enabled.reduce((sum, endpoint) => sum + endpoint.weight, 0);
	const roll = random() * total;
	let cumulative = 0;
	for (const endpoint of enabled) {
		cumulative += endpoint.weight;
		if (roll <= cumulative) return endpoint;
	}
	return enabled[enabled.length - 1]!;
}
