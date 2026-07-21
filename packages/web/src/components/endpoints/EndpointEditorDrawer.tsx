import { useEffect, useMemo, useState } from 'react';
import { isIterableClientHeader } from '@rum-load-lab/shared';
import { Drawer } from '../common/Drawer';
import { Button } from '../common/Button';
import type { EndpointEditorDrawerProps } from '../../types/props';
import type { EndpointConfig, HttpHeader, HttpMethod } from '../../types/domain';
import styles from './EndpointEditorDrawer.module.css';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const BODYLESS: HttpMethod[] = ['GET'];

const uid = () =>
	typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: Math.random().toString(36).slice(2);

function blankEndpoint(): EndpointConfig {
	return {
		id: uid(),
		name: '',
		url: '',
		method: 'POST',
		body: '{\n  \n}',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'invalid', issues: [] },
	};
}

/**
 * Create/edit an endpoint. Progressive disclosure: name/URL/method are always
 * visible; body editor is hidden for GET; headers + XSRF override + weight live
 * under an "Advanced" section. Client-side validation gates Save but the server
 * remains the source of truth on submit.
 */
export function EndpointEditorDrawer({
	open,
	endpoint,
	defaultXsrfToken,
	onSave,
	onCancel,
}: EndpointEditorDrawerProps) {
	const [draft, setDraft] = useState<EndpointConfig>(blankEndpoint);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const [bodyError, setBodyError] = useState<string>();

	useEffect(() => {
		if (open) {
			setDraft(endpoint ? structuredClone(endpoint) : blankEndpoint());
			setAdvancedOpen(Boolean(endpoint?.headers.length || endpoint?.xsrfOverride));
			setBodyError(undefined);
		}
	}, [open, endpoint]);

	const showBody = !BODYLESS.includes(draft.method);

	const errors = useMemo(() => validate(draft, showBody), [draft, showBody]);
	const canSave = errors.length === 0 && !bodyError;

	const set = <K extends keyof EndpointConfig>(key: K, value: EndpointConfig[K]) =>
		setDraft((d) => ({ ...d, [key]: value }));

	const handleFormatBody = () => {
		try {
			const parsed = JSON.parse(draft.body || '{}');
			set('body', JSON.stringify(parsed, null, 2));
			setBodyError(undefined);
		} catch (e) {
			setBodyError(e instanceof Error ? e.message : 'Invalid JSON');
		}
	};

	const handleSave = () => {
		if (showBody && draft.body?.trim()) {
			try {
				JSON.parse(draft.body);
			} catch {
				setBodyError('Body must be valid JSON');
				return;
			}
		}
		const status: EndpointConfig['validation']['status'] = errors.length > 0 ? 'invalid' : 'valid';
		onSave({ ...draft, validation: { status, issues: [] } });
	};

	return (
		<Drawer
			open={open}
			title={endpoint ? 'Edit endpoint' : 'Add endpoint'}
			onClose={onCancel}
			footer={
				<>
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
					<Button variant="primary" onClick={handleSave} disabled={!canSave}>
						{endpoint ? 'Save changes' : 'Add endpoint'}
					</Button>
				</>
			}
		>
			<div className={styles.form}>
				{/* name */}
				<label className={styles.field}>
					<span className={styles.label}>Friendly name</span>
					<input
						className={styles.input}
						value={draft.name}
						placeholder="e.g. Track purchase event"
						onChange={(e) => set('name', e.target.value)}
					/>
				</label>

				{/* method + url */}
				<div className={styles.field}>
					<span className={styles.label}>Request</span>
					<div className={styles.requestRow}>
						<select
							className={`${styles.method} mono`}
							value={draft.method}
							aria-label="HTTP method"
							onChange={(e) => set('method', e.target.value as HttpMethod)}
						>
							{METHODS.map((m) => (
								<option key={m} value={m}>
									{m}
								</option>
							))}
						</select>
						<input
							className={`${styles.input} ${styles.url} mono`}
							value={draft.url}
							placeholder="https://api.iterable.com/api/…"
							inputMode="url"
							onChange={(e) => set('url', e.target.value)}
						/>
					</div>
					{fieldError(errors, 'url')}
				</div>

				{/* body — hidden for GET */}
				{showBody && (
					<div className={styles.field}>
						<div className={styles.labelRow}>
							<span className={styles.label}>JSON body</span>
							<button type="button" className={styles.link} onClick={handleFormatBody}>
								Format
							</button>
						</div>
						<textarea
							className={`${styles.textarea} mono`}
							value={draft.body ?? ''}
							spellCheck={false}
							rows={8}
							onChange={(e) => {
								set('body', e.target.value);
								if (bodyError) setBodyError(undefined);
							}}
						/>
						{bodyError && (
							<p className={styles.error} role="alert">
								{bodyError}
							</p>
						)}
					</div>
				)}

				{/* advanced */}
				<div className={styles.advanced}>
					<button
						type="button"
						className={styles.advancedToggle}
						aria-expanded={advancedOpen}
						onClick={() => setAdvancedOpen((v) => !v)}
					>
						<span className={styles.chevron} data-open={advancedOpen}>
							›
						</span>
						Advanced — headers, XSRF override, weight
					</button>

					{advancedOpen && (
						<div className={styles.advancedBody}>
							<HeadersEditor
								headers={draft.headers}
								onChange={(headers) => set('headers', headers)}
							/>

							<label className={styles.field}>
								<span className={styles.label}>XSRF token override</span>
								<input
									className={`${styles.input} mono`}
									value={draft.xsrfOverride ?? ''}
									placeholder={defaultXsrfToken ? 'Using session default' : 'X-XSRF-TOKEN'}
									onChange={(e) => set('xsrfOverride', e.target.value || undefined)}
								/>
								<span className={styles.hint}>Leave blank to use the session default.</span>
							</label>

							<label className={styles.field}>
								<span className={styles.label}>Traffic weight</span>
								<input
									className={styles.input}
									type="number"
									min={0}
									step={1}
									value={draft.weight}
									onChange={(e) => set('weight', Math.max(0, Number(e.target.value) || 0))}
								/>
								<span className={styles.hint}>
									Relative share of requests versus other enabled endpoints.
								</span>
							</label>
						</div>
					)}
				</div>

				{/* enabled */}
				<label className={styles.checkboxRow}>
					<input
						type="checkbox"
						checked={draft.enabled}
						onChange={(e) => set('enabled', e.target.checked)}
					/>
					<span>Enabled — include in the run</span>
				</label>
			</div>
		</Drawer>
	);
}

/* ------------------------------- headers -------------------------------- */

function HeadersEditor({
	headers,
	onChange,
}: {
	headers: HttpHeader[];
	onChange: (headers: HttpHeader[]) => void;
}) {
	const update = (id: string, patch: Partial<HttpHeader>) =>
		onChange(
			headers.map((h) => {
				if (h.id !== id) return h;
				const next = { ...h, ...patch };
				if (patch.name !== undefined && isIterableClientHeader(patch.name)) {
					return h;
				}
				return next;
			}),
		);

	return (
		<div className={styles.field}>
			<span className={styles.label}>Custom headers</span>
			<p className={styles.headerHint}>
				Iterable-Client is configured in session settings and cannot be added here.
			</p>
			<div className={styles.headers}>
				{headers.map((h) => (
					<div key={h.id} className={styles.headerRow}>
						<input
							className={`${styles.input} mono`}
							value={h.name}
							placeholder="Header"
							aria-label="Header name"
							onChange={(e) => update(h.id, { name: e.target.value })}
						/>
						<input
							className={`${styles.input} mono`}
							value={h.value}
							placeholder="Value"
							aria-label="Header value"
							onChange={(e) => update(h.id, { value: e.target.value })}
						/>
						<button
							type="button"
							className={styles.removeBtn}
							aria-label="Remove header"
							onClick={() => onChange(headers.filter((x) => x.id !== h.id))}
						>
							✕
						</button>
					</div>
				))}
				<button
					type="button"
					className={styles.link}
					onClick={() => onChange([...headers, { id: uid(), name: '', value: '' }])}
				>
					+ Add header
				</button>
			</div>
		</div>
	);
}

/* ------------------------------ validation ------------------------------ */

function validate(d: EndpointConfig, showBody: boolean): { path: string; message: string }[] {
	const issues: { path: string; message: string }[] = [];
	if (!d.name.trim()) issues.push({ path: 'name', message: 'Name is required.' });
	if (!d.url.trim()) {
		issues.push({ path: 'url', message: 'URL is required.' });
	} else if (!/^https:\/\//i.test(d.url)) {
		issues.push({ path: 'url', message: 'URL must use https://' });
	} else {
		try {
			new URL(d.url);
		} catch {
			issues.push({ path: 'url', message: 'URL is not valid.' });
		}
	}
	if (showBody && d.body?.trim()) {
		try {
			JSON.parse(d.body);
		} catch {
			issues.push({ path: 'body', message: 'Body must be valid JSON.' });
		}
	}
	return issues;
}

function fieldError(errors: { path: string; message: string }[], path: string) {
	const err = errors.find((e) => e.path === path);
	if (!err) return null;
	return (
		<p className={styles.error} role="alert">
			{err.message}
		</p>
	);
}
