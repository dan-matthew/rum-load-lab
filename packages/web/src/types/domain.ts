/**
 * RUM Load Lab — Frontend domain model (UI-facing).
 *
 * NOTE FOR PRIMARY AGENT: These types mirror the shape the UI needs. The
 * canonical source of truth is the shared Zod package (e.g. `@rll/shared`).
 * Prefer importing `z.infer<...>` types from there and DELETING the duplicated
 * definitions below to avoid drift. They are provided so the frontend compiles
 * standalone before the shared package exists.
 */

/* ------------------------------- session -------------------------------- */

export interface SessionCredentials {
	/** ITERABLE_SESSION cookie value (secret — masked, sessionStorage only). */
	iterableSession: string;
	/** X-XSRF-TOKEN header value; default applied to all endpoints. */
	xsrfToken: string;
}

/* ------------------------------ endpoints ------------------------------- */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpHeader {
	id: string; // client-side stable key for list rendering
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

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
	/** dot-path to offending field, e.g. "url" | "body" | "headers.0.name" */
	path: string;
	message: string;
	severity: ValidationSeverity;
}

export interface EndpointValidation {
	status: 'valid' | 'warning' | 'invalid';
	issues: ValidationIssue[];
}

export interface EndpointConfig {
	id: string;
	name: string;
	url: string; // must be https://
	method: HttpMethod;
	/** Raw JSON string as authored in the editor. Empty/omitted for GET. */
	body?: string;
	/** Set when expanding credential pairs (not authored in the UI). */
	xsrfOverride?: string;
	/** Set when expanding credential pairs (not authored in the UI). */
	iterableSessionOverride?: string;
	/**
	 * Account credential pairs. When non-empty, each complete pair becomes a
	 * separate runnable endpoint (same URL/method/body, different auth).
	 */
	credentialPairs?: CredentialPair[];
	headers: HttpHeader[];
	/** Relative weight (integer). Weight % is derived across enabled endpoints. */
	weight: number;
	enabled: boolean;
	validation: EndpointValidation;
}

/* ----------------------------- traffic cfg ------------------------------ */

export interface TrafficConfig {
	durationSeconds: number;
	/** Combined requests scheduled during the run (primary traffic control). */
	totalRequests: number;
	maxInFlight: number;
	timeoutMs: number;
	/** 0–1 fractional jitter applied to inter-request delay. */
	jitter: number;
	/** When true, retry once on HTTP 500/502/503/504. On by default for smoke runs. */
	retryTransient?: boolean;
}

export interface RunConfig {
	endpoints: EndpointConfig[];
	traffic: TrafficConfig;
	/** Sent on every request as the Iterable-Client header. */
	iterableClient: string;
}

export const TRAFFIC_LIMITS = {
	durationSeconds: { min: 5, max: 3600, default: 500 },
	totalRequests: { min: 1, default: 3 },
	maxInFlight: { min: 1, max: 5, default: 5 },
	/** `0` disables the client-side abort entirely. Boss analytics can run minutes. */
	timeoutMs: { min: 0, max: 900000, default: 300000 },
	jitter: { min: 0, max: 1, default: 0.15 },
} as const;

/* ------------------------------ run state ------------------------------- */

export type RunStatus =
	'idle' | 'starting' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';

export type HttpStatusClass = '2xx' | '3xx' | '4xx' | '5xx' | 'error';

/** A single completed request result streamed over SSE. */
export interface RequestResult {
	id: string;
	endpointId: string;
	endpointName: string;
	method: HttpMethod;
	timestamp: number; // epoch ms request completed
	latencyMs: number;
	statusCode: number | null; // null on network/timeout error
	statusClass: HttpStatusClass;
	errorMessage?: string;
	/** Response body text (success or HTTP error). May be truncated. */
	responseBody?: string;
	/** True when responseBody was cut to the capture limit. */
	responseBodyTruncated?: boolean;
}

/** Throttled aggregate snapshot emitted by the server (~1–2 Hz). */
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
	/** Bucketed time series for the traffic chart. */
	timeSeries: TrafficBucket[];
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
	t: number; // bucket start epoch ms
	sent: number;
	succeeded: number;
	failed: number;
	p95: number;
}

/* -------------------------------- report -------------------------------- */

export interface RunReport {
	runId: string;
	startedAt: number;
	finishedAt: number;
	status: RunStatus;
	traffic: TrafficConfig;
	endpoints: EndpointReportRow[];
	totals: MetricsSnapshot;
	/** Individual request outcomes (success + failure), including response bodies. */
	requests?: RequestResult[];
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

export type ExportFormat = 'json' | 'csv';

/* --------------------------- app-level state ---------------------------- */

/** Drives the single "primary action" surfaced in the action bar. */
export type AppReadiness =
	'needs-credentials' | 'needs-endpoints' | 'invalid-config' | 'ready' | 'running' | 'completed';
