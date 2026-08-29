import type { EndpointConfig, HttpStatusClass, RunStatus, SessionCredentials } from '../types.js';
import type { ExperimentTargetMetadata, HarvestedTarget } from '../harvest/types.js';

export type ArmRole = 'control' | 'variant';

export interface ResponseSelector {
	label: string;
	path: string;
	/** Scenario step name. Omit for legacy endpoints or the first scenario step. */
	step?: string;
}

export interface ExperimentArmInput {
	slug: string;
	role: ArmRole;
	/** Comparison group, typically one imported time-window fixture. */
	group?: string;
	endpoint: EndpointConfig;
}

export interface ExperimentSuiteConfig {
	requestsPerHour: number;
	/** Run all groups together for a single non-harvested account. */
	dryRun: boolean;
	/**
	 * Minimum elapsed time after an org visit completes before that org may run
	 * again. Defaults to one hour as a cache-cooling proxy; `0` disables it.
	 */
	sameTargetMinGapMs: number;
	/** Stored so a randomized schedule can be reproduced. */
	seed: string;
}

export interface CreateSessionInput {
	name: string;
	datadogDashboardUrl?: string | null;
	clientPrefix?: string;
}

export interface CreateExperimentInput {
	sessionId: string;
	name: string;
	roundCount: number;
	timeoutMs: number;
	selectors: ResponseSelector[];
	arms: ExperimentArmInput[];
	targets?: ExperimentTargetMetadata[];
	suite?: Omit<ExperimentSuiteConfig, 'seed' | 'sameTargetMinGapMs'> & {
		seed?: string;
		sameTargetMinGapMs?: number;
	};
}

export interface StartExperimentInput {
	experimentId: string;
	credentials: SessionCredentials;
	targets?: HarvestedTarget[];
}

export interface LabSession {
	id: string;
	name: string;
	clientPrefix: string;
	datadogDashboardUrl: string | null;
	createdAt: number;
}

export interface ExperimentArm {
	id: string;
	experimentId: string;
	slug: string;
	role: ArmRole;
	group: string;
	name: string;
	iterableClient: string;
	endpoint: EndpointConfig;
}

export interface ExperimentRecord {
	id: string;
	sessionId: string;
	name: string;
	roundCount: number;
	timeoutMs: number;
	selectors: ResponseSelector[];
	suite: ExperimentSuiteConfig | null;
	status: RunStatus;
	startedAt: number | null;
	finishedAt: number | null;
	createdAt: number;
	arms: ExperimentArm[];
	targets: ExperimentTargetMetadata[];
}

export interface ExperimentRound {
	id: string;
	experimentId: string;
	index: number;
	startedAt: number;
	finishedAt: number | null;
}

export interface ArmSample {
	id: string;
	roundId: string;
	armId: string;
	targetId: string | null;
	targetLabel: string | null;
	orgId: number | null;
	projectId: number | null;
	iterableClient: string;
	statusCode: number | null;
	statusClass: HttpStatusClass;
	latencyMs: number;
	preludeLatencyMs: number | null;
	primaryLatencyMs: number | null;
	outboundRequestCount: number;
	steps: ScenarioStepSample[];
	errorMessage: string | null;
	selected: Record<string, unknown>;
	startedAt: number;
	endedAt: number;
}

export interface ScenarioStepSample {
	name: string;
	required: boolean;
	statusCode: number | null;
	statusClass: HttpStatusClass;
	latencyMs: number;
	errorMessage: string | null;
	selected: Record<string, unknown>;
}

export interface ArmSummary {
	armId: string;
	slug: string;
	role: ArmRole;
	iterableClient: string;
	count: number;
	errors: number;
	latency: {
		p50: number;
		p90: number;
		p95: number;
		p99: number;
		min: number;
		max: number;
		avg: number;
	};
}

export interface ExperimentDetail extends ExperimentRecord {
	session: LabSession;
	rounds: Array<ExperimentRound & { samples: ArmSample[] }>;
	summaries: ArmSummary[];
	datadog: {
		tracesUrl: string | null;
		dashboardUrl: string | null;
	};
}

export type ExperimentSseEventType = 'round' | 'sample' | 'done';

export interface ExperimentSseEvent {
	type: ExperimentSseEventType;
	data: unknown;
}
