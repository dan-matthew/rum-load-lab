import { Badge } from '../common/Badge';
import { hostFromUrl, pathFromUrl } from '../../lib/format';
import type { EndpointCardProps } from '../../types/props';
import type { StatusTone } from '../../types/props';
import type { EndpointConfig } from '../../types/domain';
import styles from './EndpointCard.module.css';

/**
 * Compact endpoint summary. The whole card is a button that opens the editor;
 * the enabled toggle and kebab menu stop propagation so they act independently.
 */
export function EndpointCard({
	endpoint,
	weightPercent,
	onEdit,
	onDuplicate,
	onDelete,
	onToggleEnabled,
	dragHandleProps,
}: EndpointCardProps) {
	const validation = validationBadge(endpoint.validation.status);
	const accountCount = endpoint.credentialPairs?.filter(
		(pair) => pair.iterableSession.trim() && pair.xsrfToken.trim(),
	).length ?? 0;

	return (
		<div
			className={`${styles.card} ${endpoint.enabled ? '' : styles.disabled}`}
			data-validation={endpoint.validation.status}
		>
			<span className={styles.dragHandle} aria-label="Reorder endpoint" {...dragHandleProps}>
				⠿
			</span>

			<button
				type="button"
				className={styles.main}
				onClick={onEdit}
				aria-label={`Edit ${endpoint.name}`}
			>
				<span className={`${styles.method} ${styles[`m_${endpoint.method}`]}`}>
					{endpoint.method}
				</span>

				<span className={styles.identity}>
					<span className={styles.name}>{endpoint.name || 'Untitled endpoint'}</span>
					<span className={styles.url}>
						<span className={styles.host}>{hostFromUrl(endpoint.url)}</span>
						<span className={styles.path}>{pathFromUrl(endpoint.url)}</span>
					</span>
				</span>
			</button>

			<div className={styles.meta}>
				<span className={styles.weight} title="Traffic weight">
					<span className={styles.weightBarTrack} aria-hidden="true">
						<span className={styles.weightBarFill} style={{ width: `${weightPercent}%` }} />
					</span>
					<span className="numeric">{weightPercent}%</span>
				</span>

				{accountCount > 0 && (
					<span title="Account credential pairs">
						<Badge tone="neutral">
							{accountCount} {accountCount === 1 ? 'account' : 'accounts'}
						</Badge>
					</span>
				)}

				{endpoint.chain && (
					<span title={`${endpoint.chain.method} ${endpoint.chain.url}`}>
						<Badge tone="neutral">Chained</Badge>
					</span>
				)}
				{endpoint.steps && (
					<span title={endpoint.steps.map((step) => step.name).join(', ')}>
						<Badge tone="neutral">
							Scenario · {endpoint.steps.length} {endpoint.steps.length === 1 ? 'step' : 'steps'}
						</Badge>
					</span>
				)}

				{endpoint.armSlug && (
					<span title="Experiment arm">
						<Badge tone={endpoint.armRole === 'control' ? 'info' : 'neutral'}>
							{endpoint.armRole ?? 'variant'}:{endpoint.armSlug}
						</Badge>
					</span>
				)}

				{validation && (
					<Badge tone={validation.tone} dot>
						{validation.label}
					</Badge>
				)}

				<label className={styles.toggle} title={endpoint.enabled ? 'Enabled' : 'Disabled'}>
					<input
						type="checkbox"
						checked={endpoint.enabled}
						onChange={(e) => onToggleEnabled(e.target.checked)}
					/>
					<span className={styles.track} aria-hidden="true">
						<span className={styles.thumb} />
					</span>
					<span className="sr-only">
						{endpoint.enabled ? 'Disable' : 'Enable'} {endpoint.name}
					</span>
				</label>

				<div className={styles.rowActions}>
					<button
						type="button"
						className={styles.iconBtn}
						onClick={onDuplicate}
						aria-label={`Duplicate ${endpoint.name}`}
					>
						Duplicate
					</button>
					<button
						type="button"
						className={`${styles.iconBtn} ${styles.danger}`}
						onClick={onDelete}
						aria-label={`Delete ${endpoint.name}`}
					>
						Delete
					</button>
				</div>
			</div>
		</div>
	);
}

function validationBadge(
	status: EndpointConfig['validation']['status'],
): { tone: StatusTone; label: string } | null {
	switch (status) {
		case 'invalid':
			return { tone: 'error', label: 'Invalid' };
		case 'warning':
			return { tone: 'warning', label: 'Check' };
		case 'valid':
			return null; // keep valid cards quiet — reduce visual noise
	}
}
