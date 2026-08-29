import type { SessionCredentials } from '../types.js';

export interface HarvestTargetInput {
	orgId: number;
	projectId?: number;
	projectName?: string;
}

export interface ExperimentTargetMetadata {
	id: string;
	orgId: number;
	orgName: string;
	adminEmail: string;
	projectId: number;
	projectName: string;
	label: string;
}

export interface HarvestedTarget extends ExperimentTargetMetadata {
	credentials: SessionCredentials;
}

export interface HarvestTargetsInput {
	credentials: SessionCredentials;
	targets: HarvestTargetInput[];
}

export interface BossAdminUser {
	email: string;
	orgName: string;
	orgId: number;
}

export interface BossUserContext {
	orgId: number | null;
	companyName?: string;
	project: { id: number; name: string };
	projects: Array<{ id: number; name: string }>;
}
