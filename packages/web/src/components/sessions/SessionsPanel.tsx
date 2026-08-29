import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_RESPONSE_SELECTORS, slugFromName, validateArmSlug } from '@rum-load-lab/shared';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import {
	cancelExperiment,
	createExperiment,
	createSession,
	fetchExperiment,
	harvestTargets,
	listSessionExperiments,
	listSessions,
	patchSession,
	startExperiment,
} from '../../lib/api';
import type { ImportedSuiteDefaults } from '../../lib/import-config';
import { formatClock, formatMs } from '../../lib/format';
import type {
	ArmRole,
	ArmSample,
	EndpointConfig,
	ExperimentArm,
	ExperimentDetail,
	HarvestedTarget,
	HarvestTargetInput,
	LabSession,
	SessionCredentials,
} from '../../types/domain';
import { ArmSampleDetailModal, type ArmInspectTarget } from './ArmSampleDetailModal';
import styles from './SessionsPanel.module.css';

interface SessionsPanelProps {
	endpoints: EndpointConfig[];
	credentials: SessionCredentials;
	credentialsConfigured: boolean;
	suiteDefaults?: ImportedSuiteDefaults;
}

function parseTargetList(value: string): HarvestTargetInput[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		throw new Error('Targets must be a valid JSON array');
	}
	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error('Targets must contain at least one org/project');
	}
	return parsed as HarvestTargetInput[];
}

function outboundRequests(endpoint: EndpointConfig): number {
	if (endpoint.steps?.length) return endpoint.steps.length + (endpoint.prelude ? 1 : 0);
	return 1 + (endpoint.chain ? 1 : 0);
}

function formatDuration(milliseconds: number): string {
	const minutes = Math.ceil(milliseconds / 60_000);
	const hours = Math.floor(minutes / 60);
	return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function SessionsPanel({
	endpoints,
	credentials,
	credentialsConfigured,
	suiteDefaults,
}: SessionsPanelProps) {
	const [sessions, setSessions] = useState<LabSession[]>([]);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [sessionName, setSessionName] = useState('Health A/B');
	const [dashboardUrl, setDashboardUrl] = useState('');
	const [experimentName, setExperimentName] = useState('PAST_30_DAYS table');
	const [roundCount, setRoundCount] = useState(3);
	const [requestsPerHour, setRequestsPerHour] = useState(200);
	const [timeoutMs, setTimeoutMs] = useState(300_000);
	const [selectorPath, setSelectorPath] = useState(DEFAULT_RESPONSE_SELECTORS[0]!.path);
	const [selectorLabel, setSelectorLabel] = useState(DEFAULT_RESPONSE_SELECTORS[0]!.label);
	const [selectorStep, setSelectorStep] = useState('');
	const [targetJson, setTargetJson] = useState('[]');
	const [harvestedTargets, setHarvestedTargets] = useState<HarvestedTarget[]>([]);
	const [experiments, setExperiments] = useState<ExperimentDetail[]>([]);
	const [active, setActive] = useState<ExperimentDetail | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const selected = sessions.find((session) => session.id === selectedId) ?? null;
	const enabled = endpoints.filter((endpoint) => endpoint.enabled);

	const armPreview = useMemo(
		() =>
			enabled.map((endpoint, index) => {
				const slug = endpoint.armSlug?.trim() || slugFromName(endpoint.name);
				const role: ArmRole = endpoint.armRole ?? (index === 0 ? 'control' : 'variant');
				return {
					endpoint,
					slug,
					role,
					group: endpoint.suiteGroup?.trim() || 'default',
					slugIssue: validateArmSlug(slug),
				};
			}),
		[enabled],
	);
	const suiteGroups = useMemo(() => new Set(armPreview.map((arm) => arm.group)), [armPreview]);
	const suiteMode = suiteGroups.size > 1;
	const requestsPerTarget = armPreview.reduce(
		(sum, arm) => sum + outboundRequests(arm.endpoint),
		0,
	);
	const plannedRequests = requestsPerTarget * Math.max(1, harvestedTargets.length);
	const estimatedDurationMs = (plannedRequests / requestsPerHour) * 60 * 60 * 1000;
	const canStartActive =
		active?.targets.length === 0
			? credentialsConfigured
			: Boolean(
					active &&
					active.targets.length === harvestedTargets.length &&
					active.targets.every((target) =>
						harvestedTargets.some(
							(harvested) =>
								harvested.id === target.id &&
								harvested.orgId === target.orgId &&
								harvested.projectId === target.projectId,
						),
					),
				);

	async function refreshSessions(preferId?: string) {
		const next = await listSessions();
		setSessions(next);
		setSelectedId((current) => preferId ?? current ?? next[0]?.id ?? null);
	}

	async function refreshExperiments(sessionId: string) {
		const listed = await listSessionExperiments(sessionId);
		const details = await Promise.all(listed.map((item) => fetchExperiment(item.id)));
		setExperiments(details);
		setActive((current) => {
			if (current) {
				const updated = details.find((item) => item.id === current.id);
				if (updated) return updated;
			}
			return details[0] ?? null;
		});
	}

	useEffect(() => {
		void refreshSessions().catch((err) =>
			setError(err instanceof Error ? err.message : String(err)),
		);
	}, []);

	useEffect(() => {
		if (!suiteDefaults) return;
		setRoundCount(suiteDefaults.roundCount);
		setRequestsPerHour(suiteDefaults.requestsPerHour);
		if (suiteDefaults.name) setExperimentName(suiteDefaults.name);
	}, [suiteDefaults]);

	useEffect(() => {
		if (!selectedId) {
			setExperiments([]);
			setActive(null);
			return;
		}
		const session = sessions.find((item) => item.id === selectedId);
		setDashboardUrl(session?.datadogDashboardUrl ?? '');
		void refreshExperiments(selectedId).catch((err) =>
			setError(err instanceof Error ? err.message : String(err)),
		);
	}, [selectedId]);

	useEffect(() => {
		if (!active || (active.status !== 'running' && active.status !== 'cancelling')) return;
		const source = new EventSource(`/api/experiments/${active.id}/events`);
		const onUpdate = () => {
			void fetchExperiment(active.id)
				.then((detail) => {
					setActive(detail);
					if (detail.status === 'paused') setHarvestedTargets([]);
				})
				.catch(() => undefined);
		};
		source.addEventListener('sample', onUpdate);
		source.addEventListener('round', onUpdate);
		source.addEventListener('done', () => {
			onUpdate();
			source.close();
			if (selectedId) void refreshExperiments(selectedId);
		});
		return () => source.close();
	}, [active?.id, active?.status, selectedId]);

	async function handleCreateSession() {
		setError(null);
		setBusy(true);
		try {
			const session = await createSession({
				name: sessionName,
				datadogDashboardUrl: dashboardUrl || undefined,
			});
			await refreshSessions(session.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleSaveDashboard() {
		if (!selected) return;
		setError(null);
		try {
			const session = await patchSession(selected.id, dashboardUrl.trim() || null);
			setSessions((prev) => prev.map((item) => (item.id === session.id ? session : item)));
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleHarvest() {
		setError(null);
		setBusy(true);
		try {
			const requested = parseTargetList(targetJson);
			const targets = await harvestTargets(credentials, requested);
			setHarvestedTargets(targets);
		} catch (err) {
			setHarvestedTargets([]);
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleCreateExperiment() {
		if (!selected) return;
		setError(null);
		if (armPreview.some((arm) => arm.slugIssue)) {
			setError(armPreview.find((arm) => arm.slugIssue)?.slugIssue ?? 'Invalid arm slug');
			return;
		}
		setBusy(true);
		try {
			const experiment = await createExperiment(selected.id, {
				name: experimentName,
				roundCount: suiteMode ? 1 : roundCount,
				timeoutMs,
				selectors: [
					{
						label: selectorLabel,
						path: selectorPath,
						...(selectorStep.trim() ? { step: selectorStep.trim() } : {}),
					},
				],
				arms: armPreview.map((arm) => ({
					slug: arm.slug,
					role: arm.role,
					group: arm.group,
					endpoint: arm.endpoint,
				})),
				targets: harvestedTargets.map((target) => ({
					id: target.id,
					orgId: target.orgId,
					orgName: target.orgName,
					adminEmail: target.adminEmail,
					projectId: target.projectId,
					projectName: target.projectName,
					label: target.label,
				})),
				...(suiteMode
					? {
							suite: {
								requestsPerHour: suiteDefaults?.requestsPerHour ?? requestsPerHour,
								dryRun: suiteDefaults?.dryRun ?? harvestedTargets.length === 0,
								sameTargetMinGapMs: suiteDefaults?.sameTargetMinGapMs ?? 3_600_000,
							},
						}
					: {}),
			});
			const detail = await fetchExperiment(experiment.id);
			setActive(detail);
			await refreshExperiments(selected.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleStart() {
		if (!active) return;
		setError(null);
		setBusy(true);
		try {
			await startExperiment(
				active.id,
				credentials,
				active.targets.length > 0 ? harvestedTargets : undefined,
			);
			const detail = await fetchExperiment(active.id);
			setActive(detail);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	}

	async function handleCancel() {
		if (!active) return;
		setError(null);
		try {
			await cancelExperiment(active.id);
			setActive(await fetchExperiment(active.id));
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	}

	return (
		<section className={styles.section} aria-label="Experiment sessions">
			<div className={styles.header}>
				<div>
					<h2>Sessions</h2>
					<p className={styles.hint}>
						A session is one Datadog dashboard and one <code>Iterable-Client</code> prefix shared by
						every experiment. Import the dashboard JSON by hand, then paste the URL here. Rounds
						start every arm together; selected response fields persist locally.
					</p>
				</div>
			</div>

			<div className={styles.grid}>
				<div className={styles.card}>
					<h3>Create session</h3>
					<label className={styles.field}>
						<span>Name</span>
						<input
							className={styles.input}
							value={sessionName}
							onChange={(event) => setSessionName(event.target.value)}
						/>
					</label>
					<label className={styles.field}>
						<span>Datadog dashboard URL (optional)</span>
						<input
							className={styles.input}
							value={dashboardUrl}
							placeholder="https://app.datadoghq.com/dashboard/…"
							onChange={(event) => setDashboardUrl(event.target.value)}
						/>
					</label>
					<Button variant="secondary" onClick={() => void handleCreateSession()} loading={busy}>
						Create session
					</Button>
				</div>

				<div className={styles.card}>
					<h3>Saved sessions</h3>
					{sessions.length === 0 ? (
						<p className={styles.hint}>No sessions yet.</p>
					) : (
						<ul className={styles.list}>
							{sessions.map((session) => (
								<li key={session.id}>
									<button
										type="button"
										className={session.id === selectedId ? styles.selected : styles.item}
										onClick={() => setSelectedId(session.id)}
									>
										<strong>{session.name}</strong>
										<span className={styles.mono}>{session.clientPrefix}</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>

			{selected && (
				<div className={styles.card}>
					<h3>
						{selected.name}{' '}
						<Badge tone="neutral">{`rum-load-lab-${selected.clientPrefix}-*`}</Badge>
					</h3>
					<label className={styles.field}>
						<span>Datadog dashboard URL</span>
						<div className={styles.row}>
							<input
								className={styles.input}
								value={dashboardUrl}
								onChange={(event) => setDashboardUrl(event.target.value)}
							/>
							<Button variant="secondary" onClick={() => void handleSaveDashboard()}>
								Save URL
							</Button>
						</div>
					</label>

					<div className={styles.targetBox}>
						<h3>Boss org/project targets</h3>
						<p className={styles.hint}>
							Paste org/project IDs. The server switches each target from your configured{' '}
							<code>boss.prd-itbl.co</code> session, verifies the selected project, and keeps the
							harvested credentials in memory only.
						</p>
						<label className={styles.field}>
							<span>Targets (JSON)</span>
							<textarea
								className={styles.textarea}
								value={targetJson}
								spellCheck={false}
								onChange={(event) => {
									setTargetJson(event.target.value);
									setHarvestedTargets([]);
								}}
							/>
						</label>
						<div className={styles.row}>
							<Button
								variant="secondary"
								onClick={() => void handleHarvest()}
								disabled={!credentialsConfigured}
								loading={busy}
							>
								Harvest targets
							</Button>
							{harvestedTargets.length > 0 && (
								<Badge tone="info">{harvestedTargets.length} ready</Badge>
							)}
						</div>
						{harvestedTargets.length > 0 && (
							<ul className={styles.armList}>
								{harvestedTargets.map((target) => (
									<li key={target.id}>
										<strong>{target.orgName}</strong> · {target.projectName}{' '}
										<span className={styles.mono}>
											org {target.orgId} · project {target.projectId}
										</span>
									</li>
								))}
							</ul>
						)}
					</div>

					<div className={styles.rowWrap}>
						<label className={styles.field}>
							<span>Experiment name</span>
							<input
								className={styles.input}
								value={experimentName}
								onChange={(event) => setExperimentName(event.target.value)}
							/>
						</label>
						<label className={styles.field}>
							<span>Rounds</span>
							<input
								className={styles.input}
								type="number"
								min={1}
								value={suiteMode ? 1 : roundCount}
								disabled={suiteMode || Boolean(suiteDefaults)}
								onChange={(event) => setRoundCount(Math.max(1, Number(event.target.value) || 1))}
							/>
						</label>
						{suiteMode && (
							<label className={styles.field}>
								<span>Physical requests / hour</span>
								<input
									className={styles.input}
									type="number"
									min={1}
									max={500}
									value={requestsPerHour}
									disabled={Boolean(suiteDefaults)}
									onChange={(event) =>
										setRequestsPerHour(Math.max(1, Number(event.target.value) || 1))
									}
								/>
							</label>
						)}
						<label className={styles.field}>
							<span>Timeout (ms)</span>
							<input
								className={styles.input}
								type="number"
								min={0}
								value={timeoutMs}
								onChange={(event) => setTimeoutMs(Math.max(0, Number(event.target.value) || 0))}
							/>
						</label>
					</div>
					<div className={styles.rowWrap}>
						<label className={styles.field}>
							<span>Selector label</span>
							<input
								className={styles.input}
								value={selectorLabel}
								onChange={(event) => setSelectorLabel(event.target.value)}
							/>
						</label>
						<label className={styles.field}>
							<span>Selector path</span>
							<input
								className={styles.input}
								value={selectorPath}
								onChange={(event) => setSelectorPath(event.target.value)}
							/>
						</label>
						<label className={styles.field}>
							<span>Scenario step (optional)</span>
							<input
								className={styles.input}
								value={selectorStep}
								placeholder="table"
								onChange={(event) => setSelectorStep(event.target.value)}
							/>
						</label>
					</div>

					<p className={styles.hint}>
						Arms come from enabled endpoints. Scenario steps fan out concurrently after one optional
						prelude. The hourly cap counts every prelude, step, round, and target.
					</p>
					{suiteMode && (
						<p className={styles.hint}>
							One-shot suite · {suiteGroups.size} benchmark groups · {plannedRequests} physical
							requests.{' '}
							{harvestedTargets.length === 0
								? suiteDefaults
									? 'Manifest requires harvested targets before this experiment can be created.'
									: 'Dry run: all groups start together for the configured account.'
								: `Randomized target/group visits at ${requestsPerHour}/hr · estimated ${formatDuration(estimatedDurationMs)} · ${formatDuration(suiteDefaults?.sameTargetMinGapMs ?? 3_600_000)} same-org cooldown (cache-cooling proxy; another eligible org is chosen first).${suiteDefaults ? ' Manifest defaults locked.' : ''}`}
						</p>
					)}
					<ul className={styles.armList}>
						{armPreview.map((arm) => (
							<li key={arm.endpoint.id}>
								<Badge tone={arm.role === 'control' ? 'info' : 'neutral'}>{arm.role}</Badge>{' '}
								{suiteMode && <Badge tone="neutral">{arm.group}</Badge>}{' '}
								<span className={styles.mono}>{arm.slug}</span> — {arm.endpoint.name}
								{arm.endpoint.steps?.length
									? ` · ${arm.endpoint.steps.map((step) => step.name).join(', ')}`
									: ''}
								{arm.slugIssue ? <span className={styles.error}> {arm.slugIssue}</span> : null}
							</li>
						))}
					</ul>
					<Button
						variant="primary"
						onClick={() => void handleCreateExperiment()}
						disabled={!armPreview.length}
						loading={busy}
					>
						Create experiment from endpoints
					</Button>
				</div>
			)}

			{experiments.length > 0 && (
				<div className={styles.card}>
					<h3>History</h3>
					<ul className={styles.list}>
						{experiments.map((experiment) => (
							<li key={experiment.id}>
								<button
									type="button"
									className={experiment.id === active?.id ? styles.selected : styles.item}
									onClick={() => setActive(experiment)}
								>
									<strong>{experiment.name}</strong>
									<Badge tone="neutral">{experiment.status}</Badge>
								</button>
							</li>
						))}
					</ul>
				</div>
			)}

			{active && (
				<ExperimentResults
					experiment={active}
					canStart={canStartActive}
					busy={busy}
					onStart={() => void handleStart()}
					onCancel={() => void handleCancel()}
				/>
			)}

			{error && (
				<p className={styles.error} role="alert">
					{error}
				</p>
			)}
		</section>
	);
}

function ExperimentResults({
	experiment,
	canStart,
	busy,
	onStart,
	onCancel,
}: {
	experiment: ExperimentDetail;
	canStart: boolean;
	busy: boolean;
	onStart: () => void;
	onCancel: () => void;
}) {
	const [inspect, setInspect] = useState<ArmInspectTarget | null>(null);
	const running = experiment.status === 'running' || experiment.status === 'cancelling';
	const paused = experiment.status === 'paused';
	const expectedSamples =
		experiment.roundCount * experiment.arms.length * Math.max(1, experiment.targets.length);
	const recordedSamples = experiment.rounds.reduce(
		(sum, round) =>
			sum +
			round.samples.filter(
				(sample) =>
					sample.statusCode !== 401 &&
					sample.statusCode !== 403 &&
					!sample.steps.some((step) => step.statusCode === 401 || step.statusCode === 403),
			).length,
		0,
	);
	const resultRows: Array<{
		round: ExperimentDetail['rounds'][number];
		targetId: string | null;
		targetLabel: string | null;
	}> = [];
	for (const round of experiment.rounds) {
		if (experiment.targets.length === 0) {
			resultRows.push({ round, targetId: null, targetLabel: null });
			continue;
		}
		for (const target of experiment.targets) {
			resultRows.push({ round, targetId: target.id, targetLabel: target.label });
		}
	}

	return (
		<div className={styles.card}>
			<div className={styles.headerRow}>
				<div>
					<h3>{experiment.name}</h3>
					<p className={styles.hint}>
						{experiment.status}
						{running || paused ? ` · ${recordedSamples}/${expectedSamples} samples recorded` : ''}
						{experiment.startedAt ? ` · started ${formatClock(experiment.startedAt)}` : ''}
						{experiment.finishedAt ? ` · ended ${formatClock(experiment.finishedAt)}` : ''}
					</p>
				</div>
				<div className={styles.row}>
					{experiment.status === 'idle' && (
						<Button variant="primary" onClick={onStart} disabled={!canStart} loading={busy}>
							Start experiment
						</Button>
					)}
					{paused && (
						<Button variant="primary" onClick={onStart} disabled={!canStart} loading={busy}>
							Resume experiment
						</Button>
					)}
					{(running || paused) && (
						<Button variant="danger" onClick={onCancel}>
							Cancel
						</Button>
					)}
					{experiment.datadog.dashboardUrl && (
						<a href={experiment.datadog.dashboardUrl} target="_blank" rel="noreferrer">
							Datadog dashboard
						</a>
					)}
					{experiment.datadog.tracesUrl && (
						<a href={experiment.datadog.tracesUrl} target="_blank" rel="noreferrer">
							APM traces
						</a>
					)}
				</div>
			</div>
			{(experiment.status === 'idle' || paused) &&
				experiment.targets.length > 0 &&
				!canStart && (
				<p className={styles.hint}>
					Re-harvest this experiment&apos;s {experiment.targets.length} target
					{experiment.targets.length === 1 ? '' : 's'} before{' '}
					{paused ? 'resuming' : 'starting'}.
				</p>
			)}
			{paused && (
				<p className={styles.hint}>
					Boss rejected the active credentials. Update your token, harvest the same targets again,
					then resume; completed visits will not be repeated.
				</p>
			)}

			<div className={styles.summaryGrid}>
				{experiment.summaries.map((summary) => (
					<div key={summary.armId} className={styles.summary}>
						<div>
							<Badge tone={summary.role === 'control' ? 'info' : 'neutral'}>{summary.role}</Badge>{' '}
							<span className={styles.mono}>{summary.slug}</span>
						</div>
						<p className={styles.mono}>{summary.iterableClient}</p>
						<p>
							p50 {formatMs(summary.latency.p50)} · p95 {formatMs(summary.latency.p95)} · errors{' '}
							{summary.errors}/{summary.count}
						</p>
					</div>
				))}
			</div>

			{running && resultRows.length === 0 && (
				<p className={styles.inProgress}>Experiment in progress — waiting for the first visit.</p>
			)}

			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Round</th>
							{experiment.targets.length > 0 && <th>Target</th>}
							{experiment.arms.map((arm) => (
								<th key={arm.id}>
									{arm.slug}
									<div className={styles.thSub}>
										{arm.role}
										{experiment.suite ? ` · ${arm.group}` : ''}
									</div>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{resultRows.map(({ round, targetId, targetLabel }) => (
							<tr key={`${round.id}:${targetId ?? 'default'}`}>
								<td className={styles.mono}>{round.index + 1}</td>
								{experiment.targets.length > 0 && <td>{targetLabel}</td>}
								{experiment.arms.map((arm) => {
									const sample = round.samples.find(
										(item) => item.armId === arm.id && item.targetId === targetId,
									);
									return (
										<td key={arm.id}>
											<button
												type="button"
												className={styles.cellButton}
												onClick={() => setInspect({ armId: arm.id, targetId })}
											>
												<ArmCellSummary arm={arm} sample={sample} running={running} />
											</button>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<ArmSampleDetailModal
				experiment={experiment}
				inspect={inspect}
				onClose={() => setInspect(null)}
			/>
		</div>
	);
}

function ArmCellSummary({
	arm,
	sample,
	running,
}: {
	arm: ExperimentArm;
	sample: ArmSample | undefined;
	running: boolean;
}) {
	if (!sample) {
		return (
			<span className={running ? styles.inProgress : styles.hint}>{running ? 'Waiting' : '—'}</span>
		);
	}
	const failed = Boolean(
		sample.errorMessage || sample.statusClass === 'error' || sample.statusClass === '5xx',
	);
	return (
		<div className={styles.cell}>
			<span className={failed ? styles.error : styles.mono}>
				{failed ? (sample.errorMessage ?? `HTTP ${sample.statusCode}`) : sample.statusCode} ·{' '}
				{formatMs(sample.latencyMs)}
			</span>
			<span className={styles.hint}>
				{arm.slug}
				{sample.steps.length ? ` · ${sample.steps.length} steps` : ''}
			</span>
		</div>
	);
}
