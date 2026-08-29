import { useState } from 'react';
import { Button } from '../common/Button';
import { RequestDetailModal } from './RequestDetailModal';
import type { ReportViewProps } from '../../types/props';
import type { RequestResult } from '../../types/domain';
import styles from './ReportView.module.css';

export function ReportView({ report, onExport, onRunAgain }: ReportViewProps) {
	const [selected, setSelected] = useState<RequestResult | null>(null);
	const requests = report.requests ?? [];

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

			<section className={styles.requests} aria-label="Individual requests">
				<div className={styles.requestsHeader}>
					<h3>Requests</h3>
					<p>Click a row to view the response body (success or failure).</p>
				</div>
				{requests.length === 0 ? (
					<p className={styles.emptyRequests}>
						No per-request details for this report. Re-run to capture response bodies.
					</p>
				) : (
					<ul className={styles.requestList}>
						{requests.map((result) => {
							const failed =
								result.statusClass === 'error' || (result.statusCode ?? 0) >= 400;
							return (
								<li key={result.id}>
									<button
										type="button"
										className={`${styles.requestRow} ${failed ? styles.requestFailed : ''}`}
										onClick={() => setSelected(result)}
									>
										<span className={styles.requestName}>{result.endpointName}</span>
										<span>{result.method}</span>
										<span className={failed ? styles.statusBad : styles.statusOk}>
											{result.statusCode ?? 'ERR'}
										</span>
										<span>{result.latencyMs}ms</span>
										<span className={styles.requestPreview}>
											{preview(result)}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				)}
			</section>

			<RequestDetailModal result={selected} onClose={() => setSelected(null)} />
		</section>
	);
}

function preview(result: RequestResult): string {
	if (result.errorMessage) return result.errorMessage;
	if (result.responseBody?.trim()) {
		const compact = result.responseBody.replace(/\s+/g, ' ').trim();
		return compact.length > 80 ? `${compact.slice(0, 80)}…` : compact;
	}
	return result.statusClass === '2xx' ? 'OK' : 'No body';
}
