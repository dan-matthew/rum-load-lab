import type {
	AppReadiness,
	EndpointConfig,
	ExperimentDetail,
	HarvestedTarget,
	HarvestTargetInput,
	LabSession,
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

interface ApiBody {
	error?: string;
	issues?: ValidationIssue[];
	[key: string]: unknown;
}

/**
 * A stopped server reaches the browser as an empty or HTML proxy body, which
 * `response.json()` reports as "Unexpected end of JSON input".
 */
async function readJson(response: Response): Promise<ApiBody> {
	const text = await response.text();
	if (!text.trim()) {
		throw new Error(
			`No response from the API server (HTTP ${response.status}). Is "npm run dev" still running?`,
		);
	}
	try {
		return JSON.parse(text) as ApiBody;
	} catch {
		throw new Error(`API server returned a non-JSON response (HTTP ${response.status})`);
	}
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
	const data = await readJson(response);
	return { valid: Boolean(data.valid), issues: data.issues ?? [] };
}

export async function startRun(body: RunStartBody): Promise<string> {
	const response = await fetch('/api/runs', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	const data = await readJson(response);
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
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Report unavailable');
	return data as unknown as RunReport;
}

export function toSharedRunConfig(config: RunConfig) {
	return config;
}

function endpointHasCompletePairs(endpoint: EndpointConfig): boolean {
	return Boolean(
		endpoint.credentialPairs?.some((pair) => pair.iterableSession.trim() && pair.xsrfToken.trim()),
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

export const defaultTraffic: TrafficConfig = {
	durationSeconds: 500,
	totalRequests: 3,
	maxInFlight: 5,
	timeoutMs: 300_000,
	jitter: 0.15,
	retryTransient: true,
};

export async function listSessions(): Promise<LabSession[]> {
	const response = await fetch('/api/sessions');
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to list sessions');
	return (data.sessions ?? []) as LabSession[];
}

export async function harvestTargets(
	credentials: SessionCredentials,
	targets: HarvestTargetInput[],
): Promise<HarvestedTarget[]> {
	const response = await fetch('/api/harvest/targets', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ credentials, targets }),
	});
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to harvest Boss targets');
	return (data.targets ?? []) as HarvestedTarget[];
}

export async function createSession(body: {
	name: string;
	datadogDashboardUrl?: string;
}): Promise<LabSession> {
	const response = await fetch('/api/sessions', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to create session');
	return data.session as LabSession;
}

export async function patchSession(
	id: string,
	datadogDashboardUrl: string | null,
): Promise<LabSession> {
	const response = await fetch(`/api/sessions/${id}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ datadogDashboardUrl }),
	});
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to update session');
	return data.session as LabSession;
}

export async function fetchExperiment(id: string): Promise<ExperimentDetail> {
	const response = await fetch(`/api/experiments/${id}`);
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Experiment not found');
	return data.experiment as ExperimentDetail;
}

export async function listSessionExperiments(sessionId: string): Promise<ExperimentDetail[]> {
	const response = await fetch(`/api/sessions/${sessionId}/experiments`);
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to list experiments');
	return (data.experiments ?? []) as ExperimentDetail[];
}

export async function createExperiment(
	sessionId: string,
	body: unknown,
): Promise<ExperimentDetail> {
	const response = await fetch(`/api/sessions/${sessionId}/experiments`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	const data = await readJson(response);
	if (!response.ok) {
		const first = data.issues?.[0]?.message;
		throw new Error(first ?? data.error ?? 'Failed to create experiment');
	}
	return data.experiment as ExperimentDetail;
}

export async function startExperiment(
	experimentId: string,
	credentials: SessionCredentials,
	targets?: HarvestedTarget[],
): Promise<string> {
	const response = await fetch(`/api/experiments/${experimentId}/start`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ credentials, targets }),
	});
	const data = await readJson(response);
	if (!response.ok) throw new Error(data.error ?? 'Failed to start experiment');
	return data.experimentId as string;
}

export async function cancelExperiment(experimentId: string): Promise<void> {
	const response = await fetch(`/api/experiments/${experimentId}/cancel`, { method: 'POST' });
	if (!response.ok) {
		const data = await readJson(response);
		throw new Error(data.error ?? 'Failed to cancel experiment');
	}
}
