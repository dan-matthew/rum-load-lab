import { Button } from './common/Button';
import { Badge } from './common/Badge';
import type { PrimaryActionBarProps } from '../types/props';
import styles from './PrimaryActionBar.module.css';

/**
 * The single most important control in the app: one sticky, context-aware
 * primary action whose label + behaviour derive from `readiness`/`runStatus`.
 * This is what keeps the "natural, not rigid wizard" flow legible — the user
 * always knows the one next step, while secondary steps stay optional.
 */
export function PrimaryActionBar({
	readiness,
	runStatus,
	issueCount = 0,
	onConfigureSession,
	onAddEndpoint,
	onReviewIssues,
	onReview,
	onCancel,
	onViewReport,
	onRunAgain,
	busy,
}: PrimaryActionBarProps) {
	return (
		<div className={styles.bar} role="region" aria-label="Primary action">
			<div className={styles.status}>{renderStatus(readiness, runStatus, issueCount)}</div>
			<div className={styles.action}>{renderAction()}</div>
		</div>
	);

	function renderAction() {
		switch (readiness) {
			case 'needs-credentials':
				return (
					<Button variant="primary" size="lg" onClick={onConfigureSession}>
						Configure session
					</Button>
				);
			case 'needs-endpoints':
				return (
					<Button variant="primary" size="lg" onClick={onAddEndpoint}>
						Add endpoint
					</Button>
				);
			case 'invalid-config':
				return (
					<Button variant="secondary" size="lg" onClick={onReviewIssues}>
						Review {issueCount} issue{issueCount === 1 ? '' : 's'}
					</Button>
				);
			case 'ready':
				return (
					<Button variant="primary" size="lg" onClick={onReview} loading={busy}>
						Start run
					</Button>
				);
			case 'running':
				return (
					<Button
						variant="danger"
						size="lg"
						onClick={onCancel}
						loading={runStatus === 'cancelling'}
					>
						{runStatus === 'cancelling' ? 'Cancelling…' : 'Cancel run'}
					</Button>
				);
			case 'completed':
				return (
					<div className={styles.group}>
						<Button variant="secondary" size="lg" onClick={onRunAgain}>
							Run again
						</Button>
						<Button variant="primary" size="lg" onClick={onViewReport}>
							View report
						</Button>
					</div>
				);
		}
	}
}

function renderStatus(
	readiness: PrimaryActionBarProps['readiness'],
	runStatus: PrimaryActionBarProps['runStatus'],
	issueCount: number,
) {
	switch (readiness) {
		case 'needs-credentials':
			return (
				<Badge tone="neutral" dot>
					Session not configured
				</Badge>
			);
		case 'needs-endpoints':
			return (
				<Badge tone="neutral" dot>
					No endpoints yet
				</Badge>
			);
		case 'invalid-config':
			return (
				<Badge tone="error" dot>
					{issueCount} blocking issue{issueCount === 1 ? '' : 's'}
				</Badge>
			);
		case 'ready':
			return (
				<Badge tone="success" dot>
					Ready to run
				</Badge>
			);
		case 'running':
			return (
				<Badge tone="info" dot>
					{runStatus === 'cancelling' ? 'Cancelling' : 'Running'}
				</Badge>
			);
		case 'completed':
			return (
				<Badge tone="success" dot>
					Run complete
				</Badge>
			);
	}
}
