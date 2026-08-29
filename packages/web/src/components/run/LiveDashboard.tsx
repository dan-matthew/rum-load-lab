import { useState } from 'react';
import { MetricCard } from './MetricCard';
import { Button } from '../common/Button';
import { RequestDetailModal } from '../report/RequestDetailModal';
import type { LiveDashboardProps } from '../../types/props';
import type { RequestResult } from '../../types/domain';
import styles from './LiveDashboard.module.css';

export function LiveDashboard({
	metrics,
	recentResults,
	connectionState,
	onCancel,
}: LiveDashboardProps) {
	const [selected, setSelected] = useState<RequestResult | null>(null);

	if (!metrics) return null;

	const progress =
		metrics.totalDurationSeconds > 0 ? metrics.elapsedSeconds / metrics.totalDurationSeconds : 0;

	const errorSummary = summarizeErrors(recentResults);

	return (
		<section className={styles.section} aria-label="Live run dashboard">
			<div className={styles.header}>
				<div>
					<h2>Live activity</h2>
					<p>
						Connection: {connectionState} · {metrics.status}
					</p>
				</div>
				<Button variant="danger" onClick={onCancel}>
					Cancel run
				</Button>
			</div>
			<div className={styles.grid}>
				<MetricCard label="Completed" value={String(metrics.sent)} />
				<MetricCard label="Successful" value={String(metrics.succeeded)} tone="success" />
				<MetricCard label="Failed" value={String(metrics.failed)} tone="error" />
				<MetricCard label="In flight" value={String(metrics.inFlight)} />
				<MetricCard
					label="Actual RPS"
					value={metrics.actualRps.toFixed(2)}
					sublabel={`Target ${metrics.targetRps.toFixed(2)}`}
				/>
				<MetricCard label="Progress" value={`${(progress * 100).toFixed(1)}%`} />
				<MetricCard label="p50 latency" value={`${metrics.latency.p50.toFixed(0)} ms`} />
				<MetricCard label="p95 latency" value={`${metrics.latency.p95.toFixed(0)} ms`} />
			</div>
			{errorSummary.length > 0 && (
				<div className={styles.errorSummary} role="status">
					<h3>Failure reasons</h3>
					<ul>
						{errorSummary.map((entry) => (
							<li key={entry.message}>
								<span className={styles.errorCount}>{entry.count}×</span>
								<span className={styles.errorMessage}>{entry.message}</span>
							</li>
						))}
					</ul>
				</div>
			)}
			<div className={styles.log}>
				<div className={styles.logHeader}>
					<h3>Recent requests</h3>
					<p>Click a row to view the response body</p>
				</div>
				<ul>
					{recentResults.slice(0, 20).map((result) => {
						const failed = result.statusClass === 'error' || (result.statusCode ?? 0) >= 400;
						return (
							<li key={result.id}>
								<button
									type="button"
									className={`${styles.requestRow} ${failed ? styles.failed : ''}`}
									onClick={() => setSelected(result)}
									title={result.errorMessage ?? 'View response'}
								>
									<span>{result.endpointName}</span>
									<span>{result.method}</span>
									<span className={failed ? styles.statusErr : undefined}>
										{result.statusCode ?? 'ERR'}
									</span>
									<span>{result.latencyMs}ms</span>
									<span className={styles.detail}>
										{result.errorMessage ?? (failed ? 'Request failed' : 'OK · view body')}
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			</div>
			<RequestDetailModal result={selected} onClose={() => setSelected(null)} />
		</section>
	);
}

function summarizeErrors(
	results: LiveDashboardProps['recentResults'],
): { message: string; count: number }[] {
	const counts = new Map<string, number>();
	for (const result of results) {
		if (result.statusClass !== 'error' && (result.statusCode ?? 0) < 400) continue;
		const message = result.errorMessage?.trim() || `HTTP ${result.statusCode ?? 'error'}`;
		counts.set(message, (counts.get(message) ?? 0) + 1);
	}
	return [...counts.entries()]
		.map(([message, count]) => ({ message, count }))
		.sort((a, b) => b.count - a.count);
}
