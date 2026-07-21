import { Button } from '../common/Button';
import type { ReportViewProps } from '../../types/props';
import styles from './ReportView.module.css';

export function ReportView({ report, onExport, onRunAgain }: ReportViewProps) {
	return (
		<section className={styles.section} aria-label="Run report">
			<div className={styles.header}>
				<div>
					<h2>Run report</h2>
					<p>
						{report.status} · {new Date(report.startedAt).toLocaleString()} –{' '}
						{new Date(report.finishedAt).toLocaleString()}
					</p>
				</div>
				<div className={styles.actions}>
					<Button variant="secondary" onClick={() => onExport('json')}>
						Download JSON
					</Button>
					<Button variant="secondary" onClick={() => onExport('csv')}>
						Download CSV
					</Button>
					<Button variant="primary" onClick={onRunAgain}>
						Run again
					</Button>
				</div>
			</div>
			<div className={styles.grid}>
				<div>
					<strong>Completed</strong>
					<span>{report.totals.sent}</span>
				</div>
				<div>
					<strong>Successful</strong>
					<span>{report.totals.succeeded}</span>
				</div>
				<div>
					<strong>Failed</strong>
					<span>{report.totals.failed}</span>
				</div>
				<div>
					<strong>p95 latency</strong>
					<span>{report.totals.latency.p95.toFixed(0)} ms</span>
				</div>
			</div>
			<table>
				<thead>
					<tr>
						<th>Endpoint</th>
						<th>Sent</th>
						<th>Success</th>
						<th>Failed</th>
						<th>Avg latency</th>
					</tr>
				</thead>
				<tbody>
					{report.endpoints.map((row) => (
						<tr key={row.endpointId}>
							<td>{row.name}</td>
							<td>{row.sent}</td>
							<td>{row.succeeded}</td>
							<td>{row.failed}</td>
							<td>{row.latency.mean.toFixed(0)} ms</td>
						</tr>
					))}
				</tbody>
			</table>
		</section>
	);
}
