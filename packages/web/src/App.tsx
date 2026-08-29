import { useEffect, useMemo, useState } from 'react';
import { PrimaryActionBar } from './components/PrimaryActionBar';
import { EndpointList } from './components/endpoints/EndpointList';
import { EndpointEditorDrawer } from './components/endpoints/EndpointEditorDrawer';
import { ImportConfigPanel } from './components/import/ImportConfigPanel';
import { SessionConfigPanel } from './components/session/SessionConfigPanel';
import { TrafficConfigForm } from './components/traffic/TrafficConfigForm';
import { ReviewRunModal } from './components/review/ReviewRunModal';
import { LiveDashboard } from './components/run/LiveDashboard';
import { ReportView } from './components/report/ReportView';
import { useSessionCredentials } from './hooks/useSessionCredentials';
import { useIterableClient } from './hooks/useIterableClient';
import { useRunStream } from './hooks/useRunStream';
import { useEndpoints } from './hooks/useEndpoints';
import { SessionsPanel } from './components/sessions/SessionsPanel';
import {
	cancelRun,
	defaultTraffic,
	deriveReadiness,
	fetchReport,
	startRun,
	validateConfiguration,
} from './lib/api';
import { exportReport } from './lib/export';
import {
	parseCredentialPairsJson,
	parseEndpointFiles,
	type ImportedSuiteDefaults,
	withCredentialPairs,
} from './lib/import-config';
import { formatTrafficSummary } from './lib/traffic-bounds';
import type {
	CredentialPair,
	RunConfig,
	RunReport,
	RunStatus,
	TrafficConfig,
} from './types/domain';
import styles from './App.module.css';

export function App() {
	const { credentials, update: setCredentials, clear, isConfigured } = useSessionCredentials();
	const { iterableClient, update: setIterableClient } = useIterableClient();
	const endpointsApi = useEndpoints();
	const [pendingCredentialPairs, setPendingCredentialPairs] = useState<CredentialPair[]>([]);
	const [suiteDefaults, setSuiteDefaults] = useState<ImportedSuiteDefaults | undefined>();
	const [traffic, setTraffic] = useState<TrafficConfig>(defaultTraffic);
	const [sessionOpen, setSessionOpen] = useState(false);
	const [reviewOpen, setReviewOpen] = useState(false);
	const [acknowledged, setAcknowledged] = useState(false);
	const [serverIssues, setServerIssues] = useState(endpointsApi.issues);
	const [runId, setRunId] = useState<string | null>(null);
	const [runStatus, setRunStatus] = useState<RunStatus>('idle');
	const [report, setReport] = useState<RunReport | null>(null);
	const [view, setView] = useState<'workspace' | 'report'>('workspace');
	const [workspace, setWorkspace] = useState<'load' | 'sessions'>('load');

	const config: RunConfig = useMemo(
		() => ({ endpoints: endpointsApi.endpoints, traffic, iterableClient }),
		[endpointsApi.endpoints, traffic, iterableClient],
	);

	const projection = useMemo(
		() => formatTrafficSummary(traffic.totalRequests, traffic.durationSeconds),
		[traffic],
	);

	const readiness = deriveReadiness({
		credentialsConfigured: isConfigured,
		endpoints: endpointsApi.endpoints,
		issues: [...endpointsApi.issues, ...serverIssues],
		runStatus,
		hasReport: Boolean(report),
	});

	const stream = useRunStream({
		url: runId ? `/api/runs/${runId}/events` : null,
	});

	useEffect(() => {
		if (stream.metrics?.status) {
			setRunStatus(stream.metrics.status);
		}
	}, [stream.metrics?.status]);

	useEffect(() => {
		if (stream.connectionState !== 'closed' || !runId) return;
		void fetchReport(runId)
			.then(setReport)
			.catch(() => undefined);
	}, [stream.connectionState, runId]);

	const editingEndpoint =
		endpointsApi.endpoints.find((endpoint) => endpoint.id === endpointsApi.editingId) ?? null;

	const credentialPairCount = Math.max(
		pendingCredentialPairs.length,
		...endpointsApi.endpoints.map(
			(endpoint) =>
				endpoint.credentialPairs?.filter(
					(pair) => pair.iterableSession.trim() && pair.xsrfToken.trim(),
				).length ?? 0,
		),
		0,
	);

	function handleImportEndpoints(files: Array<{ name: string; text: string }>) {
		const parsed = parseEndpointFiles(files);
		if (!parsed.ok) return parsed;

		const next =
			pendingCredentialPairs.length > 0
				? withCredentialPairs(parsed.value.endpoints, pendingCredentialPairs)
				: parsed.value.endpoints;

		endpointsApi.replaceEndpoints(next);
		setSuiteDefaults(parsed.value.suiteDefaults);
		const warningText = parsed.warnings.length ? ` (${parsed.warnings.length} warning(s))` : '';
		const pairNote =
			pendingCredentialPairs.length > 0
				? ` · attached ${pendingCredentialPairs.length} account pair(s)`
				: '';
		return {
			ok: true as const,
			summary: `Loaded ${next.length} endpoint(s) from ${files.length} file(s)${pairNote}${warningText}`,
		};
	}

	function handleImportCredentials(text: string) {
		const parsed = parseCredentialPairsJson(text);
		if (!parsed.ok) return parsed;

		setPendingCredentialPairs(parsed.value);
		if (endpointsApi.endpoints.length > 0) {
			endpointsApi.applyCredentialPairs(parsed.value);
		}
		const warningText = parsed.warnings.length ? ` (${parsed.warnings.length} warning(s))` : '';
		const attachNote =
			endpointsApi.endpoints.length > 0
				? ` · applied to ${endpointsApi.endpoints.length} endpoint(s)`
				: ' · will attach when endpoints are imported';
		return {
			ok: true as const,
			summary: `Loaded ${parsed.value.length} account pair(s)${attachNote}${warningText}`,
		};
	}

	async function handleValidate() {
		const result = await validateConfiguration(config, credentials);
		setServerIssues(result.issues);
		return result;
	}

	async function handleStartRun() {
		const validation = await handleValidate();
		if (!validation.valid) return;
		setRunStatus('starting');
		setReport(null);
		const id = await startRun({ config, credentials });
		setRunId(id);
		setReviewOpen(false);
		setAcknowledged(false);
		setView('workspace');
	}

	return (
		<div className={`${styles.app} appShell`}>
			<header className={styles.header}>
				<div className={styles.headerTop}>
					<div>
						<p className={styles.eyebrow}>Internal tooling</p>
						<h1>RUM Load Lab</h1>
						<p className={styles.subtitle}>
							Controlled, low-volume traffic against authorized Iterable endpoints.
						</p>
					</div>
					<div className={styles.tabs}>
						<button
							type="button"
							className={workspace === 'load' ? styles.tabActive : styles.tab}
							onClick={() => setWorkspace('load')}
						>
							Load run
						</button>
						<button
							type="button"
							className={workspace === 'sessions' ? styles.tabActive : styles.tab}
							onClick={() => setWorkspace('sessions')}
						>
							Sessions
						</button>
						<button className={styles.sessionButton} onClick={() => setSessionOpen(true)}>
							{isConfigured ? 'Session configured' : 'Configure session'}
						</button>
					</div>
				</div>
			</header>

			{workspace === 'load' && (
				<PrimaryActionBar
					readiness={readiness}
					runStatus={runStatus}
					issueCount={
						[...endpointsApi.issues, ...serverIssues].filter((i) => i.severity === 'error').length
					}
					onConfigureSession={() => setSessionOpen(true)}
					onAddEndpoint={endpointsApi.addEndpoint}
					onReviewIssues={() => void handleValidate()}
					onReview={() => {
						void handleValidate();
						setReviewOpen(true);
					}}
					onCancel={() => runId && void cancelRun(runId)}
					onViewReport={() => setView('report')}
					onRunAgain={() => {
						setReport(null);
						setRunStatus('idle');
						setRunId(null);
						setView('workspace');
					}}
				/>
			)}

			<main className={styles.main}>
				{workspace === 'sessions' ? (
					<>
						<ImportConfigPanel
							endpointCount={endpointsApi.endpoints.length}
							credentialPairCount={credentialPairCount}
							onImportEndpoints={handleImportEndpoints}
							onImportCredentials={handleImportCredentials}
						/>
						<EndpointList
							endpoints={endpointsApi.endpoints}
							weightPercents={endpointsApi.weightPercents}
							onAdd={endpointsApi.addEndpoint}
							onEdit={endpointsApi.setEditingId}
							onDuplicate={endpointsApi.duplicateEndpoint}
							onDelete={endpointsApi.deleteEndpoint}
							onToggleEnabled={endpointsApi.toggleEnabled}
							onReorder={endpointsApi.reorder}
						/>
						<SessionsPanel
							endpoints={endpointsApi.endpoints}
							credentials={credentials}
							credentialsConfigured={isConfigured}
							suiteDefaults={suiteDefaults}
						/>
					</>
				) : view === 'report' && report ? (
					<ReportView
						report={report}
						onExport={(format) => exportReport(report, format)}
						onRunAgain={() => {
							setReport(null);
							setRunStatus('idle');
							setRunId(null);
							setView('workspace');
						}}
					/>
				) : (
					<>
						<ImportConfigPanel
							endpointCount={endpointsApi.endpoints.length}
							credentialPairCount={credentialPairCount}
							onImportEndpoints={handleImportEndpoints}
							onImportCredentials={handleImportCredentials}
						/>
						<EndpointList
							endpoints={endpointsApi.endpoints}
							weightPercents={endpointsApi.weightPercents}
							onAdd={endpointsApi.addEndpoint}
							onEdit={endpointsApi.setEditingId}
							onDuplicate={endpointsApi.duplicateEndpoint}
							onDelete={endpointsApi.deleteEndpoint}
							onToggleEnabled={endpointsApi.toggleEnabled}
							onReorder={endpointsApi.reorder}
						/>
						{endpointsApi.endpoints.length > 0 && (
							<TrafficConfigForm config={traffic} onChange={setTraffic} projection={projection} />
						)}
						{stream.metrics && (
							<LiveDashboard
								metrics={stream.metrics}
								recentResults={stream.recentResults}
								connectionState={stream.connectionState}
								onCancel={() => runId && void cancelRun(runId)}
							/>
						)}
					</>
				)}
			</main>

			<SessionConfigPanel
				open={sessionOpen}
				credentials={credentials}
				iterableClient={iterableClient}
				onIterableClientChange={setIterableClient}
				onChange={setCredentials}
				onClear={clear}
				onClose={() => setSessionOpen(false)}
				isConfigured={isConfigured}
			/>

			<EndpointEditorDrawer
				open={Boolean(endpointsApi.editingId)}
				endpoint={editingEndpoint}
				onSave={endpointsApi.saveEndpoint}
				onCancel={() => endpointsApi.setEditingId(null)}
			/>

			<ReviewRunModal
				open={reviewOpen}
				traffic={traffic}
				iterableClient={iterableClient}
				endpoints={endpointsApi.endpoints}
				weightPercents={endpointsApi.weightPercents}
				issues={[...endpointsApi.issues, ...serverIssues]}
				projection={projection}
				acknowledged={acknowledged}
				onAcknowledgeChange={setAcknowledged}
				onConfirm={() => void handleStartRun()}
				onCancel={() => setReviewOpen(false)}
			/>
		</div>
	);
}
