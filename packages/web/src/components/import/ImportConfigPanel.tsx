import { useRef, useState } from 'react';
import { Button } from '../common/Button';
import type { ImportConfigPanelProps } from '../../types/props';
import styles from './ImportConfigPanel.module.css';

export function ImportConfigPanel({
	endpointCount,
	credentialPairCount,
	onImportEndpoints,
	onImportCredentials,
}: ImportConfigPanelProps) {
	const endpointsInputRef = useRef<HTMLInputElement>(null);
	const credentialsInputRef = useRef<HTMLInputElement>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function readFile(
		file: File | undefined,
		handler: (text: string) => { ok: true; summary: string } | { ok: false; error: string },
	) {
		setMessage(null);
		setError(null);
		if (!file) return;
		try {
			const text = await file.text();
			const result = handler(text);
			if (result.ok) setMessage(result.summary);
			else setError(result.error);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to read file');
		}
	}

	return (
		<section className={styles.section} aria-label="Import configuration">
			<div className={styles.header}>
				<div>
					<h2>Import</h2>
					<p className={styles.hint}>
						Load endpoint templates and harvested account sessions from JSON files. Credentials
						attach as account pairs on every endpoint.
					</p>
				</div>
				<div className={styles.counts}>
					<span>{endpointCount} endpoint{endpointCount === 1 ? '' : 's'}</span>
					<span aria-hidden="true">·</span>
					<span>
						{credentialPairCount} account pair{credentialPairCount === 1 ? '' : 's'}
					</span>
				</div>
			</div>

			<div className={styles.actions}>
				<input
					ref={endpointsInputRef}
					type="file"
					accept="application/json,.json"
					className={styles.fileInput}
					aria-label="Import endpoints JSON"
					onChange={(event) => {
						const file = event.target.files?.[0];
						void readFile(file, onImportEndpoints);
						event.target.value = '';
					}}
				/>
				<input
					ref={credentialsInputRef}
					type="file"
					accept="application/json,.json"
					className={styles.fileInput}
					aria-label="Import credentials JSON"
					onChange={(event) => {
						const file = event.target.files?.[0];
						void readFile(file, onImportCredentials);
						event.target.value = '';
					}}
				/>
				<Button variant="secondary" onClick={() => endpointsInputRef.current?.click()}>
					Import endpoints…
				</Button>
				<Button variant="secondary" onClick={() => credentialsInputRef.current?.click()}>
					Import credentials…
				</Button>
			</div>

			{message && <p className={styles.message}>{message}</p>}
			{error && (
				<p className={styles.error} role="alert">
					{error}
				</p>
			)}
		</section>
	);
}
