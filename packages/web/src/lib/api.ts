import type {
	AppReadiness,
	EndpointConfig,
	RunConfig,
	RunReport,
	RunStatus,
	SessionCredentials,
	TrafficConfig,
	ValidationIssue,
} from '../types/domain';

export interface RunStartBody {
	config: RunConfig;
	credentials: SessionCredentials;
}

export async function validateConfiguration(
	config: RunConfig,
	credentials?: SessionCredentials,
): Promise<{ valid: boolean; issues: ValidationIssue[] }> {
	const response = await fetch('/api/validate', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ config, credentials }),
	});
	const data = await response.json();
	return { valid: Boolean(data.valid), issues: data.issues ?? [] };
}

export async function startRun(body: RunStartBody): Promise<string> {
	const response = await fetch('/api/runs', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	const data = await response.json();
	if (!response.ok) {
		throw new Error(data.error ?? 'Failed to start run');
	}
	return data.runId as string;
}

export async function cancelRun(runId: string): Promise<void> {
	await fetch(`/api/runs/${runId}/cancel`, { method: 'POST' });
}

export async function fetchReport(runId: string): Promise<RunReport> {
	const response = await fetch(`/api/runs/${runId}/report`);
	const data = await response.json();
	if (!response.ok) throw new Error(data.error ?? 'Report unavailable');
	return data as RunReport;
}

export function toSharedRunConfig(config: RunConfig) {
	return config;
}

function endpointHasCompletePairs(endpoint: EndpointConfig): boolean {
	return Boolean(
		endpoint.credentialPairs?.some(
			(pair) => pair.iterableSession.trim() && pair.xsrfToken.trim(),
		),
	);
}

/** Global session OR every enabled endpoint carries its own account pairs. */
export function hasRunnableCredentials(
	credentialsConfigured: boolean,
	endpoints: EndpointConfig[],
): boolean {
	if (credentialsConfigured) return true;
	const enabled = endpoints.filter((endpoint) => endpoint.enabled);
	return enabled.length > 0 && enabled.every(endpointHasCompletePairs);
}

export function deriveReadiness(args: {
	credentialsConfigured: boolean;
	endpoints: EndpointConfig[];
	issues: ValidationIssue[];
	runStatus: RunStatus;
	hasReport: boolean;
}): AppReadiness {
	if (args.runStatus === 'running' || args.runStatus === 'cancelling') return 'running';
	if (args.hasReport || args.runStatus === 'completed' || args.runStatus === 'cancelled') {
		return 'completed';
	}
	if (!args.endpoints.length) return 'needs-endpoints';
	if (!hasRunnableCredentials(args.credentialsConfigured, args.endpoints)) {
		return 'needs-credentials';
	}
	if (args.issues.some((issue) => issue.severity === 'error')) return 'invalid-config';
	return 'ready';
}

import { defaultTotalForDuration } from './traffic-bounds';

export const defaultTraffic: TrafficConfig = {
	durationSeconds: 3600,
	totalRequests: defaultTotalForDuration(3600),
	maxInFlight: 5,
	timeoutMs: 30_000,
	jitter: 0.15,
};
