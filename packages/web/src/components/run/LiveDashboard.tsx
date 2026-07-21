import { MetricCard } from './MetricCard';
import { Button } from '../common/Button';
import type { LiveDashboardProps } from '../../types/props';
import styles from './LiveDashboard.module.css';

export function LiveDashboard({
	metrics,
	recentResults,
	connectionState,
	onCancel,
}: LiveDashboardProps) {
	if (!metrics) return null;

	const progress =
		metrics.totalDurationSeconds > 0 ? metrics.elapsedSeconds / metrics.totalDurationSeconds : 0;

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
			<div className={styles.log}>
				<h3>Recent requests</h3>
				<ul>
					{recentResults.slice(0, 20).map((result) => (
						<li key={result.id}>
							<span>{result.endpointName}</span>
							<span>{result.method}</span>
							<span>{result.statusCode ?? 'ERR'}</span>
							<span>{result.latencyMs}ms</span>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}
