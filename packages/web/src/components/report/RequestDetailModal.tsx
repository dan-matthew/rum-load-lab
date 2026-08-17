import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../common/Button';
import type { RequestResult } from '../../types/domain';
import styles from './RequestDetailModal.module.css';

export interface RequestDetailModalProps {
	result: RequestResult | null;
	onClose: () => void;
}

export function RequestDetailModal({ result, onClose }: RequestDetailModalProps) {
	useEffect(() => {
		if (!result) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') onClose();
		};
		document.addEventListener('keydown', onKey);
		const previous = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.removeEventListener('keydown', onKey);
			document.body.style.overflow = previous;
		};
	}, [result, onClose]);

	if (!result) return null;

	const failed = result.statusClass === 'error' || (result.statusCode ?? 0) >= 400;
	const statusLabel = result.statusCode != null ? String(result.statusCode) : 'ERR';
	const body = formatBody(result.responseBody);
	const hasBody = Boolean(result.responseBody?.trim());

	return createPortal(
		<div className={styles.overlay} role="presentation" data-modal-open="true" onClick={onClose}>
			<div
				className={styles.modal}
				role="dialog"
				aria-modal="true"
				aria-labelledby="request-detail-title"
				onClick={(event) => event.stopPropagation()}
			>
				<header className={styles.header}>
					<div>
						<h2 id="request-detail-title">Request response</h2>
						<p className={styles.meta}>
							{result.endpointName} · {result.method} ·{' '}
							<span className={failed ? styles.bad : styles.ok}>{statusLabel}</span> ·{' '}
							{result.latencyMs}ms
						</p>
					</div>
					<Button variant="ghost" onClick={onClose}>
						Close
					</Button>
				</header>

				{result.errorMessage && (
					<div className={styles.errorBox} role="alert">
						<strong>Error</strong>
						<pre>{result.errorMessage}</pre>
					</div>
				)}

				{result.responseBodyTruncated && (
					<p className={styles.truncatedNote}>Response body was truncated for display.</p>
				)}

				<div className={styles.bodySection}>
					<div className={styles.bodyHeader}>
						<h3>{failed && !hasBody ? 'Details' : 'Response body'}</h3>
						{hasBody && (
							<Button
								variant="secondary"
								onClick={() => void navigator.clipboard.writeText(result.responseBody ?? '')}
							>
								Copy
							</Button>
						)}
					</div>
					<pre className={styles.body}>
						{hasBody
							? body
							: result.errorMessage
								? '(no response body — transport/timeout error)'
								: '(empty response body)'}
					</pre>
				</div>
			</div>
		</div>,
		document.body,
	);
}

function formatBody(raw: string | undefined): string {
	if (!raw) return '';
	try {
		return JSON.stringify(JSON.parse(raw), null, 2);
	} catch {
		return raw;
	}
}
