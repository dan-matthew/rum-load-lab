import { ITERABLE_CLIENT_HEADER } from '@rum-load-lab/shared';
import { Drawer } from '../common/Drawer';
import { MaskedField } from './MaskedField';
import { Button } from '../common/Button';
import type { SessionConfigPanelProps } from '../../types/props';
import styles from './SessionConfigPanel.module.css';

export function SessionConfigPanel({
	open,
	credentials,
	iterableClient,
	onIterableClientChange,
	onChange,
	onClear,
	onClose,
	isConfigured,
}: SessionConfigPanelProps) {
	return (
		<Drawer
			open={open}
			title="Session settings"
			onClose={onClose}
			footer={
				<div className={styles.footer}>
					<Button variant="ghost" onClick={onClear}>
						Clear session data
					</Button>
					<Button variant="primary" onClick={onClose}>
						Done
					</Button>
				</div>
			}
		>
			<p className={styles.intro}>
				Credentials are kept in this browser tab only and are never written to disk or included in
				exported reports.
			</p>
			<div className={styles.fields}>
				<MaskedField
					id="iterable-session"
					label="ITERABLE_SESSION"
					value={credentials.iterableSession}
					onChange={(value) => onChange({ ...credentials, iterableSession: value })}
					hint="Sent as the ITERABLE_SESSION cookie on every request. Optional when every enabled endpoint has account credential pairs."
				/>
				<MaskedField
					id="xsrf-token"
					label="Default X-XSRF-TOKEN"
					value={credentials.xsrfToken}
					onChange={(value) => onChange({ ...credentials, xsrfToken: value })}
					hint="Also sent as the XSRF-TOKEN cookie unless an endpoint uses account credential pairs."
				/>
			</div>
			<div className={styles.lockedHeader}>
				<span className={styles.lockedLabel}>Request header (required)</span>
				<div className={styles.lockedHeaderRow}>
					<input
						className={`${styles.input} mono`}
						value={ITERABLE_CLIENT_HEADER}
						readOnly
						aria-label="Iterable-Client header name"
					/>
					<input
						className={`${styles.input} mono`}
						value={iterableClient}
						onChange={(event) => onIterableClientChange(event.target.value)}
						aria-label="Iterable-Client header value"
						placeholder="rum-load-lab"
					/>
				</div>
				<p className={styles.lockedHint}>
					Sent on every request. The header name is fixed and cannot be removed.
				</p>
			</div>
			<p className={styles.status}>
				{isConfigured ? 'Session configured' : 'Session not configured yet'}
			</p>
		</Drawer>
	);
}
