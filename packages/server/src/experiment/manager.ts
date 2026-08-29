import type { DatabaseSync } from 'node:sqlite';
import {
	buildArmIterableClient,
	buildScenarioHopIterableClient,
	calculatePercentiles,
	datadogDashboardUrl,
	datadogTracesUrl,
	DEFAULT_RESPONSE_SELECTORS,
	extractSelectedValue,
	newSessionClientPrefix,
	validateArmSlug,
	validateSessionPrefix,
} from '@rum-load-lab/shared';
import type { AppEnv } from '../env.js';
import type { ExperimentTargetMetadata } from '../harvest/types.js';
import { executeRequest, type ScenarioStepExecutionResult } from '../run/executor.js';
import {
	validateChain,
	validateEndpointJsonBody,
	validateScenario,
	validateUrl,
} from '../safety/validation.js';
import { redactUnknown } from '../safety/redact.js';
import type { SessionCredentials, ValidationIssue } from '../types.js';
import { sanitizeEndpointForStore } from './sanitize.js';
import {
	abortableSleep,
	createSeededRandom,
	DEFAULT_SAME_ORG_CACHE_COOLDOWN_MS,
	randomizedGapMs,
	selectCooldownAwareVisit,
	shuffledSuiteVisits,
	suiteVisitCooldownKey,
} from './scheduler.js';
import {
	countOutboundRequestsSince,
	failInterruptedExperiments,
	finishRound,
	getExperiment,
	getSession,
	insertExperiment,
	insertRound,
	insertSample,
	insertSession,
	listExperiments,
	listRoundsWithSamples,
	listSessions,
	updateExperimentStatus,
	updateSessionDashboard,
} from './store.js';
import type {
	ArmSample,
	CreateExperimentInput,
	CreateSessionInput,
	ExperimentArm,
	ExperimentDetail,
	ExperimentRecord,
	ExperimentSseEvent,
	LabSession,
	ResponseSelector,
	StartExperimentInput,
} from './types.js';

type SseSubscriber = (event: ExperimentSseEvent) => void;

interface ActiveExperiment {
	id: string;
	status: ExperimentRecord['status'];
	abortController: AbortController;
	subscribers: Set<SseSubscriber>;
}

interface RuntimeTarget {
	metadata: ExperimentTargetMetadata | null;
	credentials: SessionCredentials;
}

class ExperimentAuthPausedError extends Error {
	constructor() {
		super('Experiment paused because Boss credentials were rejected');
		this.name = 'ExperimentAuthPausedError';
	}
}

export class ExperimentValidationError extends Error {
	constructor(public readonly issues: ValidationIssue[]) {
		super('Invalid experiment configuration');
		this.name = 'ExperimentValidationError';
	}
}

export class ExperimentManager {
	private active: ActiveExperiment | null = null;
	private extraBusy: () => boolean = () => false;

	constructor(
		private readonly env: AppEnv,
		private readonly db: DatabaseSync,
	) {
		failInterruptedExperiments(db);
	}

	setBusyCheck(fn: () => boolean): void {
		this.extraBusy = fn;
	}

	hasActiveExperiment(): boolean {
		return Boolean(this.active && !this.isTerminal(this.active.status));
	}

	createSession(input: CreateSessionInput): LabSession {
		const name = input.name.trim();
		if (!name) {
			throw new ExperimentValidationError([
				{ path: 'name', message: 'Session name is required', severity: 'error' },
			]);
		}

		let clientPrefix = input.clientPrefix?.trim() || newSessionClientPrefix();
		const prefixIssue = validateSessionPrefix(clientPrefix);
		if (prefixIssue) {
			throw new ExperimentValidationError([
				{ path: 'clientPrefix', message: prefixIssue, severity: 'error' },
			]);
		}

		for (let attempt = 0; attempt < 8; attempt += 1) {
			const session: LabSession = {
				id: crypto.randomUUID(),
				name,
				clientPrefix,
				datadogDashboardUrl: input.datadogDashboardUrl?.trim() || null,
				createdAt: Date.now(),
			};
			try {
				insertSession(this.db, session);
				return session;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (!message.includes('UNIQUE') || input.clientPrefix?.trim()) {
					throw error;
				}
				clientPrefix = newSessionClientPrefix();
			}
		}
		throw new Error('Could not allocate a unique session client prefix');
	}

	patchSession(id: string, datadogDashboardUrl: string | null): LabSession {
		const session = getSession(this.db, id);
		if (!session) throw new Error('Session not found');
		const url = datadogDashboardUrl?.trim() || null;
		if (url) {
			try {
				const parsed = new URL(url);
				if (parsed.protocol !== 'https:') {
					throw new ExperimentValidationError([
						{
							path: 'datadogDashboardUrl',
							message: 'Dashboard URL must use HTTPS',
							severity: 'error',
						},
					]);
				}
			} catch (error) {
				if (error instanceof ExperimentValidationError) throw error;
				throw new ExperimentValidationError([
					{
						path: 'datadogDashboardUrl',
						message: 'Enter a valid dashboard URL',
						severity: 'error',
					},
				]);
			}
		}
		updateSessionDashboard(this.db, id, url);
		return getSession(this.db, id)!;
	}

	listSessions(): LabSession[] {
		return listSessions(this.db);
	}

	getSession(id: string): LabSession | null {
		return getSession(this.db, id);
	}

	createExperiment(input: CreateExperimentInput): ExperimentRecord {
		const session = getSession(this.db, input.sessionId);
		if (!session) {
			throw new ExperimentValidationError([
				{ path: 'sessionId', message: 'Session not found', severity: 'error' },
			]);
		}

		const issues = this.validateExperimentInput(input, session.clientPrefix);
		if (issues.some((issue) => issue.severity === 'error')) {
			throw new ExperimentValidationError(issues);
		}

		const selectors = input.selectors.length > 0 ? input.selectors : DEFAULT_RESPONSE_SELECTORS;
		const now = Date.now();
		const experimentId = crypto.randomUUID();
		const arms: ExperimentArm[] = input.arms.map((arm) => ({
			id: crypto.randomUUID(),
			experimentId,
			slug: arm.slug.trim(),
			role: arm.role,
			group: arm.group?.trim() || 'default',
			name: arm.endpoint.name,
			iterableClient: buildArmIterableClient(session.clientPrefix, arm.slug.trim()),
			endpoint: sanitizeEndpointForStore(arm.endpoint),
		}));
		const targets = (input.targets ?? []).map((target) => ({ ...target }));

		const record: Omit<ExperimentRecord, 'arms' | 'targets'> = {
			id: experimentId,
			sessionId: session.id,
			name: input.name.trim(),
			roundCount: input.roundCount,
			timeoutMs: input.timeoutMs,
			selectors,
			suite: input.suite
				? {
						requestsPerHour: input.suite.requestsPerHour,
						dryRun: input.suite.dryRun,
						sameTargetMinGapMs:
							input.suite.sameTargetMinGapMs ?? DEFAULT_SAME_ORG_CACHE_COOLDOWN_MS,
						seed: input.suite.seed?.trim() || crypto.randomUUID(),
					}
				: null,
			status: 'idle',
			startedAt: null,
			finishedAt: null,
			createdAt: now,
		};
		insertExperiment(this.db, record, arms, targets);
		return getExperiment(this.db, experimentId)!;
	}

	listExperiments(sessionId?: string): ExperimentRecord[] {
		return listExperiments(this.db, sessionId);
	}

	getDetail(experimentId: string): ExperimentDetail {
		const experiment = getExperiment(this.db, experimentId);
		if (!experiment) throw new Error('Experiment not found');
		const session = getSession(this.db, experiment.sessionId);
		if (!session) throw new Error('Session not found');
		const rounds = listRoundsWithSamples(this.db, experimentId);
		const fromMs = experiment.startedAt ?? experiment.createdAt;
		const toMs = experiment.finishedAt ?? Date.now();
		return {
			...experiment,
			session,
			rounds,
			datadog: {
				tracesUrl: datadogTracesUrl({
					sessionPrefix: session.clientPrefix,
					fromMs,
					toMs,
				}),
				dashboardUrl: datadogDashboardUrl({
					dashboardUrl: session.datadogDashboardUrl,
					fromMs,
					toMs,
				}),
			},
			summaries: summarizeArms(
				experiment,
				rounds.flatMap((round) => round.samples),
			),
		};
	}

	async startExperiment(input: StartExperimentInput): Promise<{ experimentId: string }> {
		if (this.hasActiveExperiment()) {
			throw new Error('An experiment is already in progress');
		}
		if (this.extraBusy()) {
			throw new Error('A load run is already in progress');
		}

		const experiment = getExperiment(this.db, input.experimentId);
		if (!experiment) throw new Error('Experiment not found');
		if (experiment.status !== 'idle' && experiment.status !== 'paused') {
			throw new Error('Experiment has already been started');
		}
		if (experiment.status === 'paused' && !experiment.suite) {
			throw new Error('Only experiment suites can be resumed');
		}

		const targetCount = Math.max(1, experiment.targets.length);
		const requestsPerRound = experiment.arms.reduce(
			(sum, arm) => sum + outboundRequestsPerArm(arm.endpoint),
			0,
		);
		const planned = experiment.roundCount * requestsPerRound * targetCount;
		const recent = countOutboundRequestsSince(this.db, Date.now() - 60 * 60 * 1000);
		const immediatePlanned =
			experiment.suite && !experiment.suite.dryRun
				? maximumGroupRequestCount(experiment.arms)
				: planned;
		if (
			(!experiment.suite || experiment.suite.dryRun) &&
			recent + immediatePlanned > this.env.MAX_REQUESTS_PER_HOUR
		) {
			throw new ExperimentValidationError([
				{
					path: 'roundCount',
					message: `Experiment would immediately send ${immediatePlanned} outbound requests; ${recent} already used in the last hour (cap ${this.env.MAX_REQUESTS_PER_HOUR})`,
					severity: 'error',
				},
			]);
		}

		const runtimeTargets = this.resolveRuntimeTargets(experiment, input);

		const startedAt = experiment.startedAt ?? Date.now();
		updateExperimentStatus(this.db, experiment.id, 'running', { startedAt });
		this.active = {
			id: experiment.id,
			status: 'running',
			abortController: new AbortController(),
			subscribers: new Set(),
		};
		void this.executeExperiment(experiment, runtimeTargets);
		return { experimentId: experiment.id };
	}

	subscribe(experimentId: string, subscriber: SseSubscriber): () => void {
		if (this.active?.id === experimentId) {
			this.active.subscribers.add(subscriber);
			if (this.isTerminal(this.active.status)) {
				subscriber({ type: 'done', data: this.safeDetail(experimentId) });
			}
			return () => {
				this.active?.subscribers.delete(subscriber);
			};
		}

		const experiment = getExperiment(this.db, experimentId);
		if (!experiment) throw new Error('Experiment not found');
		if (
			this.isTerminal(experiment.status) ||
			experiment.status === 'idle' ||
			experiment.status === 'paused'
		) {
			queueMicrotask(() => {
				subscriber({ type: 'done', data: this.safeDetail(experimentId) });
			});
			return () => undefined;
		}
		throw new Error('Experiment not found');
	}

	cancelExperiment(experimentId: string): void {
		const experiment = getExperiment(this.db, experimentId);
		if (experiment?.status === 'paused') {
			updateExperimentStatus(this.db, experimentId, 'cancelled', { finishedAt: Date.now() });
			return;
		}
		if (!this.active || this.active.id !== experimentId) {
			throw new Error('Experiment not found');
		}
		if (this.isTerminal(this.active.status)) return;
		this.active.status = 'cancelling';
		updateExperimentStatus(this.db, experimentId, 'cancelling');
		this.active.abortController.abort();
	}

	private validateExperimentInput(
		input: CreateExperimentInput,
		sessionPrefix: string,
	): ValidationIssue[] {
		const issues: ValidationIssue[] = [];
		if (!input.name.trim()) {
			issues.push({ path: 'name', message: 'Experiment name is required', severity: 'error' });
		}
		if (!Number.isInteger(input.roundCount) || input.roundCount < 1) {
			issues.push({
				path: 'roundCount',
				message: 'Round count must be a positive integer',
				severity: 'error',
			});
		}
		if (!Number.isFinite(input.timeoutMs) || input.timeoutMs < 0) {
			issues.push({
				path: 'timeoutMs',
				message: 'Timeout must be 0 or greater',
				severity: 'error',
			});
		}
		if (input.arms.length < 1) {
			issues.push({ path: 'arms', message: 'At least one arm is required', severity: 'error' });
		}
		const slugs = new Set<string>();
		const controlsByGroup = new Map<string, number>();
		const armsByGroup = new Map<string, number>();
		for (const [index, arm] of input.arms.entries()) {
			const group = arm.group?.trim() || 'default';
			armsByGroup.set(group, (armsByGroup.get(group) ?? 0) + 1);
			if (group.length > 80) {
				issues.push({
					path: `arms.${index}.group`,
					message: 'Arm group must be 80 characters or fewer',
					severity: 'error',
				});
			}
			const slugIssue = validateArmSlug(arm.slug);
			if (slugIssue) {
				issues.push({ path: `arms.${index}.slug`, message: slugIssue, severity: 'error' });
			} else if (slugs.has(arm.slug.trim().toLowerCase())) {
				issues.push({
					path: `arms.${index}.slug`,
					message: 'Arm slugs must be unique',
					severity: 'error',
				});
			} else {
				slugs.add(arm.slug.trim().toLowerCase());
			}
			if (arm.role === 'control') {
				controlsByGroup.set(group, (controlsByGroup.get(group) ?? 0) + 1);
			} else if (!controlsByGroup.has(group)) {
				controlsByGroup.set(group, 0);
			}
			try {
				const armClient = buildArmIterableClient(sessionPrefix, arm.slug.trim() || 'control');
				if (arm.endpoint.steps) {
					if (arm.endpoint.prelude) {
						buildScenarioHopIterableClient(armClient, 'prelude');
					}
					for (const step of arm.endpoint.steps) {
						buildScenarioHopIterableClient(armClient, step.name);
					}
				}
			} catch (error) {
				issues.push({
					path: `arms.${index}.slug`,
					message: error instanceof Error ? error.message : String(error),
					severity: 'error',
				});
			}
			const endpointIssues = arm.endpoint.steps
				? validateScenario(arm.endpoint, this.env.allowedHostnames)
				: [
						...validateUrl(arm.endpoint.url, this.env.allowedHostnames),
						...validateEndpointJsonBody(arm.endpoint),
						...validateChain(arm.endpoint, this.env.allowedHostnames),
					];
			issues.push(
				...endpointIssues.map((issue) => ({
					...issue,
					path: `arms.${index}.${issue.path}`,
				})),
			);
			for (const [selectorIndex, selector] of input.selectors.entries()) {
				if (selector.step && !arm.endpoint.steps?.some((step) => step.name === selector.step)) {
					issues.push({
						path: `selectors.${selectorIndex}.step`,
						message: `Arm "${arm.slug}" has no scenario step named "${selector.step}"`,
						severity: 'error',
					});
				}
			}
		}
		if (input.suite) {
			for (const [group, controls] of controlsByGroup) {
				// A singleton group is an isolated benchmark, so its role is
				// descriptive rather than comparative. Multi-arm groups still
				// need one control for an A/B comparison.
				if (armsByGroup.get(group) === 1) continue;
				if (controls === 1) continue;
				issues.push({
					path: 'arms',
					message: `Group "${group}" needs exactly one control arm`,
					severity: 'error',
				});
			}
		} else {
			const controls = input.arms.filter((arm) => arm.role === 'control').length;
			if (controls !== 1) {
				issues.push({
					path: 'arms',
					message: 'Exactly one control arm is required',
					severity: 'error',
				});
			}
		}
		const targetIds = new Set<string>();
		for (const [index, target] of (input.targets ?? []).entries()) {
			if (
				!target.id ||
				!Number.isSafeInteger(target.orgId) ||
				!Number.isSafeInteger(target.projectId) ||
				!target.label.trim()
			) {
				issues.push({
					path: `targets.${index}`,
					message: 'Each target needs id, org/project metadata, and a label',
					severity: 'error',
				});
			}
			if (targetIds.has(target.id)) {
				issues.push({
					path: `targets.${index}.id`,
					message: 'Target ids must be unique',
					severity: 'error',
				});
			}
			targetIds.add(target.id);
		}
		const requestsPerRound = input.arms.reduce(
			(sum, arm) => sum + outboundRequestsPerArm(arm.endpoint),
			0,
		);
		const planned = input.roundCount * requestsPerRound * Math.max(1, input.targets?.length ?? 0);
		if (input.suite) {
			if (input.roundCount !== 1) {
				issues.push({
					path: 'roundCount',
					message: 'Experiment suites run every arm exactly once and require one round',
					severity: 'error',
				});
			}
			const targetCount = input.targets?.length ?? 0;
			if (input.suite.dryRun !== (targetCount === 0)) {
				issues.push({
					path: 'suite.dryRun',
					message: input.suite.dryRun
						? 'Dry-run suites cannot include harvested targets'
						: 'A scheduled suite needs harvested targets',
					severity: 'error',
				});
			}
			if (
				!Number.isFinite(input.suite.requestsPerHour) ||
				input.suite.requestsPerHour <= 0 ||
				input.suite.requestsPerHour > this.env.MAX_REQUESTS_PER_HOUR
			) {
				issues.push({
					path: 'suite.requestsPerHour',
					message: `Suite request rate must be between 1 and ${this.env.MAX_REQUESTS_PER_HOUR} per hour`,
					severity: 'error',
				});
			}
			if (
				!Number.isSafeInteger(input.suite.sameTargetMinGapMs ?? 0) ||
				(input.suite.sameTargetMinGapMs ?? 0) < 0
			) {
				issues.push({
					path: 'suite.sameTargetMinGapMs',
					message: 'Suite same-target minimum gap must be a non-negative integer',
					severity: 'error',
				});
			}
			const groups = new Set(input.arms.map((arm) => arm.group?.trim() || 'default'));
			if (groups.size < 2) {
				issues.push({
					path: 'arms',
					message: 'An experiment suite needs at least two groups',
					severity: 'error',
				});
			}
			const maxVisit = Math.max(
				...Array.from(groups, (group) =>
					input.arms
						.filter((arm) => (arm.group?.trim() || 'default') === group)
						.reduce((sum, arm) => sum + outboundRequestsPerArm(arm.endpoint), 0),
				),
			);
			if (maxVisit > this.env.MAX_REQUESTS_PER_HOUR) {
				issues.push({
					path: 'arms',
					message: `One suite visit sends ${maxVisit} requests, above the hourly cap`,
					severity: 'error',
				});
			}
			if ((input.targets?.length ?? 0) === 0 && planned > this.env.MAX_REQUESTS_PER_HOUR) {
				issues.push({
					path: 'arms',
					message: `Dry run would immediately send ${planned} requests, above the hourly cap`,
					severity: 'error',
				});
			}
		} else if (planned > this.env.MAX_REQUESTS_PER_HOUR) {
			issues.push({
				path: 'roundCount',
				message: `Underlying outbound requests (${planned}) exceed the ${this.env.MAX_REQUESTS_PER_HOUR}/hr cap`,
				severity: 'error',
			});
		}
		return issues;
	}

	private async executeExperiment(
		experiment: ExperimentRecord,
		targets: RuntimeTarget[],
	): Promise<void> {
		const active = this.active;
		if (!active) return;

		let status: ExperimentRecord['status'] = 'completed';
		try {
			if (experiment.suite) {
				await this.executeSuite(experiment, targets, active);
				if (active.abortController.signal.aborted) status = 'cancelled';
				return;
			}
			for (let index = 0; index < experiment.roundCount; index += 1) {
				if (active.abortController.signal.aborted) {
					status = 'cancelled';
					break;
				}
				const roundId = crypto.randomUUID();
				const startedAt = Date.now();
				insertRound(this.db, {
					id: roundId,
					experimentId: experiment.id,
					index,
					startedAt,
					finishedAt: null,
				});
				this.emit({ type: 'round', data: { roundId, index, startedAt } });

				// Keep A/B arms lockstep for each org/project, but process targets
				// sequentially so a 70-org harvest does not create hundreds of
				// simultaneous analytics queries.
				for (const target of targets) {
					if (active.abortController.signal.aborted) break;
					await Promise.all(
						experiment.arms.map((arm) => this.runArm(experiment, arm, roundId, target, active)),
					);
				}
				finishRound(this.db, roundId, Date.now());
			}
			if (active.abortController.signal.aborted) status = 'cancelled';
		} catch (error) {
			if (error instanceof ExperimentAuthPausedError) {
				status = 'paused';
			} else {
				status = active.abortController.signal.aborted ? 'cancelled' : 'failed';
				console.error('Experiment failed:', redactUnknown(error));
			}
		} finally {
			if (status === 'paused') {
				updateExperimentStatus(this.db, experiment.id, status);
			} else {
				updateExperimentStatus(this.db, experiment.id, status, { finishedAt: Date.now() });
			}
			active.status = status;
			this.emit({ type: 'done', data: this.safeDetail(experiment.id) });
			this.active = null;
		}
	}

	private async executeSuite(
		experiment: ExperimentRecord,
		targets: RuntimeTarget[],
		active: ActiveExperiment,
	): Promise<void> {
		const suite = experiment.suite!;
		const previousRounds = listRoundsWithSamples(this.db, experiment.id);
		const unfinishedRound = previousRounds.find((round) => round.finishedAt === null);
		const roundId = unfinishedRound?.id ?? crypto.randomUUID();
		const startedAt = unfinishedRound?.startedAt ?? Date.now();
		if (!unfinishedRound) {
			insertRound(this.db, {
				id: roundId,
				experimentId: experiment.id,
				index: 0,
				startedAt,
				finishedAt: null,
			});
		}
		this.emit({ type: 'round', data: { roundId, index: 0, startedAt } });

		const grouped = groupArms(experiment.arms);
		if (suite.dryRun) {
			await Promise.all(
				[...grouped.values()].map((arms) =>
					this.runVisit(experiment, arms, roundId, targets[0]!, active),
				),
			);
		} else {
			const random = createSeededRandom(suite.seed);
			const visits = shuffledSuiteVisits(targets, [...grouped.keys()], random);
			const lastVisitedAt = new Map<string, number>();
			if (unfinishedRound) {
				for (let index = visits.length - 1; index >= 0; index -= 1) {
					const visit = visits[index]!;
					const targetId = visit.target.metadata?.id ?? null;
					const arms = grouped.get(visit.group)!;
					const completedSamples = arms.map((arm) =>
						unfinishedRound.samples
							.filter(
								(sample) =>
									sample.armId === arm.id &&
									sample.targetId === targetId &&
									!isAuthRejectedSample(sample),
							)
							.at(-1),
					);
					if (completedSamples.some((sample) => !sample)) continue;
					visits.splice(index, 1);
					const completedAt = Math.max(...completedSamples.map((sample) => sample!.endedAt));
					const cooldownKey = suiteVisitCooldownKey(visit.target.metadata);
					lastVisitedAt.set(
						cooldownKey,
						Math.max(lastVisitedAt.get(cooldownKey) ?? 0, completedAt),
					);
				}
			}
			let nextDueAt = Date.now();
			let visitIndex = 0;
			while (visits.length > 0) {
				if (active.abortController.signal.aborted) break;
				const selection = selectCooldownAwareVisit(
					visits,
					(target) => suiteVisitCooldownKey(target.metadata),
					lastVisitedAt,
					suite.sameTargetMinGapMs,
					Date.now(),
				);
				if (selection.waitMs > 0) {
					await abortableSleep(selection.waitMs, active.abortController.signal);
					nextDueAt = Math.max(nextDueAt, Date.now());
					if (active.abortController.signal.aborted) break;
					continue;
				}
				const [visit] = visits.splice(selection.index, 1);
				if (!visit) break;
				const arms = grouped.get(visit.group)!;
				const requestCount = arms.reduce(
					(sum, arm) => sum + outboundRequestsPerArm(arm.endpoint),
					0,
				);
				if (visitIndex > 0) {
					nextDueAt += randomizedGapMs(requestCount, suite.requestsPerHour, random);
					await abortableSleep(Math.max(0, nextDueAt - Date.now()), active.abortController.signal);
				}
				await this.waitForHourlyCapacity(requestCount, active.abortController.signal);
				if (active.abortController.signal.aborted) break;
				await this.runVisit(experiment, arms, roundId, visit.target, active);
				lastVisitedAt.set(suiteVisitCooldownKey(visit.target.metadata), Date.now());
				visitIndex += 1;
			}
		}
		finishRound(this.db, roundId, Date.now());
	}

	private async runVisit(
		experiment: ExperimentRecord,
		arms: ExperimentArm[],
		roundId: string,
		target: RuntimeTarget,
		active: ActiveExperiment,
	): Promise<void> {
		const samples = await Promise.all(
			arms.map((arm) => this.runArm(experiment, arm, roundId, target, active)),
		);
		if (samples.some(isAuthRejectedSample)) {
			throw new ExperimentAuthPausedError();
		}
	}

	private async waitForHourlyCapacity(requestCount: number, signal: AbortSignal): Promise<void> {
		while (!signal.aborted) {
			const recent = countOutboundRequestsSince(this.db, Date.now() - 60 * 60 * 1000);
			if (recent + requestCount <= this.env.MAX_REQUESTS_PER_HOUR) return;
			await abortableSleep(1000, signal);
		}
	}

	private async runArm(
		experiment: ExperimentRecord,
		arm: ExperimentArm,
		roundId: string,
		target: RuntimeTarget,
		active: ActiveExperiment,
	): Promise<ArmSample> {
		const startedAt = Date.now();
		const executed = await executeRequest({
			endpoint: arm.endpoint,
			credentials: target.credentials,
			iterableClient: arm.iterableClient,
			timeoutMs: experiment.timeoutMs,
			allowedHostnames: this.env.allowedHostnames,
			signal: active.abortController.signal,
		});
		const endedAt = Date.now();
		const selected = extractSelectors(
			executed.result.responseBody,
			executed.stepResults,
			experiment.selectors,
		);
		const steps = (executed.stepResults ?? []).map((step) => ({
			name: step.name,
			required: step.required,
			statusCode: step.statusCode,
			statusClass: step.statusClass,
			latencyMs: step.latencyMs,
			errorMessage: step.errorMessage ?? null,
			selected: extractSelectorsFromBody(
				step.responseBody,
				experiment.selectors.filter(
					(selector) =>
						selector.step === step.name || (!selector.step && executed.stepResults?.[0] === step),
				),
			),
		}));
		const sample: ArmSample = {
			id: crypto.randomUUID(),
			roundId,
			armId: arm.id,
			targetId: target.metadata?.id ?? null,
			targetLabel: target.metadata?.label ?? null,
			orgId: target.metadata?.orgId ?? null,
			projectId: target.metadata?.projectId ?? null,
			iterableClient: arm.iterableClient,
			statusCode: executed.result.statusCode,
			statusClass: executed.result.statusClass,
			latencyMs: executed.result.latencyMs,
			preludeLatencyMs: executed.preludeLatencyMs ?? null,
			primaryLatencyMs: executed.primaryLatencyMs ?? null,
			outboundRequestCount: executed.outboundRequestCount,
			steps,
			errorMessage: executed.result.errorMessage ?? null,
			selected,
			startedAt,
			endedAt,
		};
		insertSample(this.db, sample);
		this.emit({
			type: 'sample',
			data: {
				roundId,
				armId: arm.id,
				slug: arm.slug,
				role: arm.role,
				target: target.metadata,
				iterableClient: arm.iterableClient,
				sample,
			},
		});
		return sample;
	}

	private emit(event: ExperimentSseEvent): void {
		if (!this.active) return;
		for (const subscriber of this.active.subscribers) {
			subscriber(event);
		}
	}

	private resolveRuntimeTargets(
		experiment: ExperimentRecord,
		input: StartExperimentInput,
	): RuntimeTarget[] {
		if (experiment.targets.length === 0) {
			if (!isCompleteCredentials(input.credentials)) {
				throw new ExperimentValidationError([
					{
						path: 'credentials',
						message: 'Session credentials are required to start an experiment',
						severity: 'error',
					},
				]);
			}
			return [{ metadata: null, credentials: input.credentials }];
		}

		const supplied = new Map((input.targets ?? []).map((target) => [target.id, target]));
		const runtime = experiment.targets.map((metadata) => {
			const target = supplied.get(metadata.id);
			if (!target || !isCompleteCredentials(target.credentials)) {
				throw new ExperimentValidationError([
					{
						path: 'targets',
						message: `Re-harvest credentials for ${metadata.label} before starting`,
						severity: 'error',
					},
				]);
			}
			if (target.orgId !== metadata.orgId || target.projectId !== metadata.projectId) {
				throw new ExperimentValidationError([
					{
						path: 'targets',
						message: `Harvested target metadata changed for ${metadata.label}`,
						severity: 'error',
					},
				]);
			}
			return { metadata, credentials: target.credentials };
		});
		if (supplied.size !== runtime.length) {
			throw new ExperimentValidationError([
				{
					path: 'targets',
					message: 'Harvested targets do not match this experiment',
					severity: 'error',
				},
			]);
		}
		return runtime;
	}

	private safeDetail(experimentId: string): ExperimentDetail | { error: string } {
		try {
			return this.getDetail(experimentId);
		} catch (error) {
			return { error: redactUnknown(error) };
		}
	}

	private isTerminal(status: ExperimentRecord['status']): boolean {
		return status === 'completed' || status === 'cancelled' || status === 'failed';
	}
}

function extractSelectors(
	responseBody: string | undefined,
	stepResults: ScenarioStepExecutionResult[] | undefined,
	selectors: ResponseSelector[],
): Record<string, unknown> {
	const selected: Record<string, unknown> = {};
	for (const selector of selectors) {
		const source = selector.step
			? stepResults?.find((step) => step.name === selector.step)?.responseBody
			: responseBody;
		Object.assign(selected, extractSelectorsFromBody(source, [selector]));
	}
	return selected;
}

function isAuthRejectedSample(sample: ArmSample): boolean {
	return (
		sample.statusCode === 401 ||
		sample.statusCode === 403 ||
		sample.steps.some((step) => step.statusCode === 401 || step.statusCode === 403)
	);
}

function extractSelectorsFromBody(
	responseBody: string | undefined,
	selectors: ResponseSelector[],
): Record<string, unknown> {
	const selected: Record<string, unknown> = {};
	if (!responseBody) return selected;
	let payload: unknown;
	try {
		payload = JSON.parse(responseBody);
	} catch {
		return selected;
	}
	for (const selector of selectors) {
		selected[selector.label] = extractSelectedValue(payload, selector.path);
	}
	return selected;
}

export function outboundRequestsPerArm(endpoint: ExperimentArm['endpoint']): number {
	if (endpoint.steps) {
		return endpoint.steps.length + (endpoint.prelude ? 1 : 0);
	}
	return 1 + (endpoint.chain ? 1 : 0);
}

function groupArms(arms: ExperimentArm[]): Map<string, ExperimentArm[]> {
	const grouped = new Map<string, ExperimentArm[]>();
	for (const arm of arms) {
		const group = grouped.get(arm.group) ?? [];
		group.push(arm);
		grouped.set(arm.group, group);
	}
	return grouped;
}

function maximumGroupRequestCount(arms: ExperimentArm[]): number {
	return Math.max(
		0,
		...[...groupArms(arms).values()].map((group) =>
			group.reduce((sum, arm) => sum + outboundRequestsPerArm(arm.endpoint), 0),
		),
	);
}

function isCompleteCredentials(credentials: SessionCredentials): boolean {
	return Boolean(credentials.iterableSession.trim() && credentials.xsrfToken.trim());
}

export function summarizeArms(
	experiment: ExperimentRecord,
	samples: ArmSample[],
): Array<{
	armId: string;
	slug: string;
	role: ExperimentArm['role'];
	iterableClient: string;
	count: number;
	errors: number;
	latency: ReturnType<typeof calculatePercentiles>;
}> {
	return experiment.arms.map((arm) => {
		const armSamples = samples.filter(
			(sample) => sample.armId === arm.id && !isAuthRejectedSample(sample),
		);
		const errors = armSamples.filter(
			(sample) =>
				sample.errorMessage || sample.statusClass === 'error' || sample.statusClass === '5xx',
		).length;
		return {
			armId: arm.id,
			slug: arm.slug,
			role: arm.role,
			iterableClient: arm.iterableClient,
			count: armSamples.length,
			errors,
			latency: calculatePercentiles(armSamples.map((sample) => sample.latencyMs)),
		};
	});
}
