export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
	path: string;
	message: string;
	severity: ValidationSeverity;
}

export interface EndpointValidation {
	status: 'valid' | 'warning' | 'invalid';
	issues: ValidationIssue[];
}

export interface HttpHeader {
	id: string;
	name: string;
	value: string;
}

/** Per-account auth pair. Each pair expands into its own runnable endpoint. */
export interface CredentialPair {
	id: string;
	/** Optional display label (e.g. org/project). */
	label?: string;
	iterableSession: string;
	xsrfToken: string;
}

/** Prelude hop whose JSON response feeds the primary endpoint body. */
export interface ChainConfig {
	url: string;
	method: HttpMethod;
	body?: string;
	/** Field (dotted path) collected from the prelude JSON (e.g. campaignId). */
	select: string;
	/** Body field on the primary request that receives the collected values. */
	assignTo: string;
}

/** One request in an experiment scenario's concurrent fan-out. */
export interface ScenarioStep {
	/** Stable name used by selectors and persisted step metrics. */
	name: string;
	url: string;
	method: HttpMethod;
	body?: string;
	/** Required by default. A required failure fails the whole arm sample. */
	required?: boolean;
}

export interface EndpointConfig {
	id: string;
	name: string;
	url: string;
	method: HttpMethod;
	body?: string;
	xsrfOverride?: string;
	/** Per-endpoint ITERABLE_SESSION; set when expanding credential pairs. */
	iterableSessionOverride?: string;
	/**
	 * Account credential pairs. When non-empty, each complete pair becomes a
	 * separate runnable endpoint (same URL/method/body, different auth).
	 */
	credentialPairs?: CredentialPair[];
	headers: HttpHeader[];
	/**
	 * Optional prelude request. Response values feed this endpoint; timed as one unit.
	 */
	chain?: ChainConfig;
	/**
	 * Experiment-only scenario prelude. It runs once, then its selected values
	 * are assigned into every scenario step body before the concurrent fan-out.
	 */
	prelude?: ChainConfig;
	/** Experiment-only named requests executed concurrently after `prelude`. */
	steps?: ScenarioStep[];
	weight: number;
	enabled: boolean;
	validation: EndpointValidation;
}

export interface TrafficConfig {
	durationSeconds: number;
	totalRequests: number;
	maxInFlight: number;
	timeoutMs: number;
	jitter: number;
	/** When true, retry once on HTTP 500/502/503/504. Off by default on the wire; UI defaults on. */
	retryTransient?: boolean;
}

export interface SessionCredentials {
	iterableSession: string;
	xsrfToken: string;
}

export interface RunConfig {
	endpoints: EndpointConfig[];
	traffic: TrafficConfig;
	/** Sent on every request as the Iterable-Client header. */
	iterableClient: string;
}

export type RunStatus =
	| 'idle'
	| 'starting'
	| 'running'
	| 'paused'
	| 'cancelling'
	| 'completed'
	| 'cancelled'
	| 'failed';

export type HttpStatusClass = '2xx' | '3xx' | '4xx' | '5xx' | 'error';

export interface RequestResult {
	id: string;
	endpointId: string;
	endpointName: string;
	method: HttpMethod;
	timestamp: number;
	latencyMs: number;
	statusCode: number | null;
	statusClass: HttpStatusClass;
	errorMessage?: string;
	/** Response body text (success or HTTP error). May be truncated. */
	responseBody?: string;
	/** True when responseBody was cut to the capture limit. */
	responseBodyTruncated?: boolean;
}

export interface LatencyStats {
	p50: number;
	p90: number;
	p95: number;
	p99: number;
	min: number;
	max: number;
	mean: number;
}

export interface TrafficBucket {
	t: number;
	sent: number;
	succeeded: number;
	failed: number;
	p95: number;
}

export interface MetricsSnapshot {
	status: RunStatus;
	elapsedSeconds: number;
	totalDurationSeconds: number;
	sent: number;
	succeeded: number;
	failed: number;
	inFlight: number;
	actualRps: number;
	targetRps: number;
	latency: LatencyStats;
	statusDistribution: Record<HttpStatusClass, number>;
	timeSeries: TrafficBucket[];
}

export interface EndpointReportRow {
	endpointId: string;
	name: string;
	method: HttpMethod;
	host: string;
	sent: number;
	succeeded: number;
	failed: number;
	latency: LatencyStats;
	statusDistribution: Record<HttpStatusClass, number>;
}

export interface RunReport {
	runId: string;
	startedAt: number;
	finishedAt: number;
	status: RunStatus;
	traffic: TrafficConfig;
	endpoints: EndpointReportRow[];
	totals: MetricsSnapshot;
	/** Individual request outcomes (success + failure), including response bodies. */
	requests: RequestResult[];
}

export interface ValidateRequestBody {
	config: RunConfig;
	credentials?: SessionCredentials;
}

export interface StartRunRequestBody {
	config: RunConfig;
	credentials: SessionCredentials;
}

export interface ValidationResponse {
	valid: boolean;
	issues: ValidationIssue[];
	effectiveTraffic?: TrafficConfig;
}

export interface Clock {
	now(): number;
	setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
	clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

export const EMPTY_LATENCY: LatencyStats = {
	p50: 0,
	p90: 0,
	p95: 0,
	p99: 0,
	min: 0,
	max: 0,
	mean: 0,
};

export const EMPTY_STATUS_DISTRIBUTION: Record<HttpStatusClass, number> = {
	'2xx': 0,
	'3xx': 0,
	'4xx': 0,
	'5xx': 0,
	error: 0,
};
