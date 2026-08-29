import { createPortal } from 'react-dom';
import { ITERABLE_CLIENT_HEADER } from '@rum-load-lab/shared';
import { Button } from '../common/Button';
import { impliedRequestsPerHour } from '../../lib/traffic-bounds';
import type { ReviewRunModalProps } from '../../types/props';
import styles from './ReviewRunModal.module.css';

export function ReviewRunModal({
	open,
	traffic,
	iterableClient,
	endpoints,
	weightPercents,
	issues,
	projection,
	acknowledged,
	onAcknowledgeChange,
	onConfirm,
	onCancel,
}: ReviewRunModalProps) {
	if (!open) return null;

	const enabled = endpoints.filter((endpoint) => endpoint.enabled);

	return createPortal(
		<div className={styles.overlay} role="presentation" data-modal-open="true" onClick={onCancel}>
			<div
				className={styles.modal}
				role="dialog"
				aria-modal="true"
				aria-labelledby="review-title"
				onClick={(event) => event.stopPropagation()}
			>
				<h2 id="review-title">Review run</h2>
				<p className={styles.lead}>
					Confirm this configuration before sending traffic to authorized Iterable endpoints.
				</p>
				<dl className={styles.summary}>
					<div>
						<dt>Enabled endpoints</dt>
						<dd>{enabled.length}</dd>
					</div>
					<div>
						<dt>Duration</dt>
						<dd>{traffic.durationSeconds}s</dd>
					</div>
					<div>
						<dt>Total requests</dt>
						<dd>{traffic.totalRequests}</dd>
					</div>
					<div>
						<dt>Equivalent rate</dt>
						<dd>
							{Math.round(impliedRequestsPerHour(traffic.totalRequests, traffic.durationSeconds))}{' '}
							req/hr
						</dd>
					</div>
					<div>
						<dt>Schedule</dt>
						<dd>{projection}</dd>
					</div>
					<div>
						<dt>Max in-flight</dt>
						<dd>{traffic.maxInFlight}</dd>
					</div>
					<div>
						<dt>Timeout</dt>
						<dd>
							{traffic.timeoutMs > 0 ? `${(traffic.timeoutMs / 1000).toFixed(0)}s` : 'None'}
						</dd>
					</div>
					<div>
						<dt>Jitter</dt>
						<dd>{traffic.jitter > 0 ? 'Enabled' : 'Disabled'}</dd>
					</div>
					<div>
						<dt>Retry 500/502/503/504</dt>
						<dd>{traffic.retryTransient ? 'Once' : 'Off'}</dd>
					</div>
					<div>
						<dt>{ITERABLE_CLIENT_HEADER}</dt>
						<dd className="mono">{iterableClient.trim() || 'rum-load-lab'}</dd>
					</div>
				</dl>
				<div className={styles.endpoints}>
					<h3>Endpoint allocation</h3>
					<ul>
						{enabled.map((endpoint) => (
							<li key={endpoint.id}>
								<strong>{endpoint.name}</strong> — {endpoint.method}{' '}
								{new URL(endpoint.url || 'https://example.com').hostname} ·{' '}
								{(weightPercents[endpoint.id] ?? 0).toFixed(1)}%
							</li>
						))}
					</ul>
				</div>
				{issues.length > 0 && (
					<div className={styles.warnings}>
						{issues.map((issue) => (
							<p key={`${issue.path}-${issue.message}`}>{issue.message}</p>
						))}
					</div>
				)}
				<label className={styles.ack}>
					<input
						type="checkbox"
						checked={acknowledged}
						onChange={(event) => onAcknowledgeChange(event.target.checked)}
					/>
					<span>I confirm I am authorized to test every enabled endpoint.</span>
				</label>
				<div className={styles.actions}>
					<Button variant="ghost" onClick={onCancel}>
						Back
					</Button>
					<Button variant="primary" disabled={!acknowledged} onClick={onConfirm}>
						Start run
					</Button>
				</div>
			</div>
		</div>,
		document.body,
	);
}
