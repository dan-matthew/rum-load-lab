import { useEffect, useMemo, useState } from 'react';
import { isIterableClientHeader } from '@rum-load-lab/shared';
import { Drawer } from '../common/Drawer';
import { Button } from '../common/Button';
import type { EndpointEditorDrawerProps } from '../../types/props';
import type { ChainConfig, CredentialPair, EndpointConfig, HttpHeader, HttpMethod } from '../../types/domain';
import styles from './EndpointEditorDrawer.module.css';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const BODYLESS: HttpMethod[] = ['GET'];

const uid = () =>
	typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: Math.random().toString(36).slice(2);

function blankPair(): CredentialPair {
	return { id: uid(), label: '', iterableSession: '', xsrfToken: '' };
}

function blankChain(): ChainConfig {
	return {
		url: '',
		method: 'POST',
		body: '{\n  \n}',
		select: 'campaignId',
		assignTo: 'campaignIds',
	};
}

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
 * visible; body editor is hidden for GET; headers + credential pairs + weight
 * live under an "Advanced" section. Client-side validation gates Save but the
 * server remains the source of truth on submit.
 */
export function EndpointEditorDrawer({
	open,
	endpoint,
	onSave,
	onCancel,
}: EndpointEditorDrawerProps) {
	const [draft, setDraft] = useState<EndpointConfig>(blankEndpoint);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const [bodyError, setBodyError] = useState<string>();

	useEffect(() => {
		if (open) {
			setDraft(endpoint ? structuredClone(endpoint) : blankEndpoint());
			setAdvancedOpen(
				Boolean(
					endpoint?.headers.length ||
						endpoint?.credentialPairs?.length ||
						endpoint?.chain ||
						endpoint?.steps,
				),
			);
			setBodyError(undefined);
		}
	}, [open, endpoint]);

	const isScenario = Boolean(draft.steps);
	const showBody = !isScenario && !BODYLESS.includes(draft.method);
	const hasPairs = Boolean(draft.credentialPairs?.length);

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
		const pairs = (draft.credentialPairs ?? []).filter(
			(pair) => pair.label?.trim() || pair.iterableSession.trim() || pair.xsrfToken.trim(),
		);
		const chain = draft.chain?.url.trim()
			? {
					...draft.chain,
					url: draft.chain.url.trim(),
					select: draft.chain.select.trim(),
					assignTo: draft.chain.assignTo.trim(),
					body: draft.chain.method === 'GET' ? undefined : draft.chain.body,
				}
			: undefined;
		const prelude = draft.prelude?.url.trim()
			? {
					...draft.prelude,
					url: draft.prelude.url.trim(),
					select: draft.prelude.select.trim(),
					assignTo: draft.prelude.assignTo.trim(),
					body: draft.prelude.method === 'GET' ? undefined : draft.prelude.body,
				}
			: undefined;
		const status: EndpointConfig['validation']['status'] = errors.length > 0 ? 'invalid' : 'valid';
		onSave({
			...draft,
			xsrfOverride: undefined,
			iterableSessionOverride: undefined,
			credentialPairs: pairs.length ? pairs : undefined,
			chain,
			prelude,
			validation: { status, issues: [] },
		});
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

				<div className={styles.requestRow}>
					<label className={styles.field}>
						<span className={styles.label}>Arm slug</span>
						<input
							className={`${styles.input} mono`}
							value={draft.armSlug ?? ''}
							placeholder="control"
							onChange={(e) => set('armSlug', e.target.value)}
						/>
					</label>
					<label className={styles.field}>
						<span className={styles.label}>Arm role</span>
						<select
							className={styles.method}
							value={draft.armRole ?? 'variant'}
							onChange={(e) => set('armRole', e.target.value as 'control' | 'variant')}
						>
							<option value="control">control</option>
							<option value="variant">variant</option>
						</select>
					</label>
				</div>

				{/* method + url */}
				{isScenario ? (
					<div className={styles.pairCard}>
						<span className={styles.label}>
							Scenario · {draft.steps?.length ?? 0} concurrent steps
						</span>
						<p className={styles.headerHint}>
							{draft.prelude ? 'One shared prelude, then ' : ''}
							{draft.steps?.map((step) => step.name).join(', ')}. Edit scenario request
							shapes in JSON and re-import.
						</p>
					</div>
				) : (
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
				)}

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
						Advanced — headers, chained request, accounts, weight
					</button>

					{advancedOpen && (
						<div className={styles.advancedBody}>
							<HeadersEditor
								headers={draft.headers}
								onChange={(headers) => set('headers', headers)}
							/>

							{!isScenario && (
								<>
									<ChainEditor
										chain={draft.chain}
										onChange={(chain) => set('chain', chain)}
									/>
									{fieldError(errors, 'chain')}
								</>
							)}

							<CredentialPairsEditor
								pairs={draft.credentialPairs ?? []}
								onChange={(credentialPairs) =>
									set('credentialPairs', credentialPairs.length ? credentialPairs : undefined)
								}
							/>
							{fieldError(errors, 'credentialPairs')}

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
									Relative share of requests versus other enabled endpoints
									{hasPairs ? ' (split evenly across account pairs).' : '.'}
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
					<span>Enabled — include in {isScenario ? 'the experiment' : 'the run'}</span>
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

/* ----------------------------- chained request --------------------------- */

function ChainEditor({
	chain,
	onChange,
}: {
	chain: ChainConfig | undefined;
	onChange: (chain: ChainConfig | undefined) => void;
}) {
	const enabled = Boolean(chain);
	const update = (patch: Partial<ChainConfig>) =>
		onChange({ ...(chain ?? blankChain()), ...patch });

	return (
		<div className={styles.field}>
			<label className={styles.checkboxRow}>
				<input
					type="checkbox"
					checked={enabled}
					onChange={(e) => onChange(e.target.checked ? chain ?? blankChain() : undefined)}
				/>
				<span>Chained request — run a prelude and feed its response into this body</span>
			</label>
			{enabled && chain && (
				<div className={styles.pairCard}>
					<p className={styles.headerHint}>
						The prelude runs first. Values at <span className="mono">select</span> are written
						into this request&apos;s <span className="mono">assignTo</span> field. Latency is
						measured across both hops as one unit.
					</p>
					<div className={styles.field}>
						<span className={styles.label}>Prelude request</span>
						<div className={styles.requestRow}>
							<select
								className={`${styles.method} mono`}
								value={chain.method}
								aria-label="Chain HTTP method"
								onChange={(e) => update({ method: e.target.value as HttpMethod })}
							>
								{METHODS.map((m) => (
									<option key={m} value={m}>
										{m}
									</option>
								))}
							</select>
							<input
								className={`${styles.input} ${styles.url} mono`}
								value={chain.url}
								placeholder="https://app.iterable.com/analyticsv2/campaigns-for-metrics"
								inputMode="url"
								onChange={(e) => update({ url: e.target.value })}
							/>
						</div>
					</div>
					{chain.method !== 'GET' && (
						<label className={styles.field}>
							<span className={styles.label}>Prelude JSON body</span>
							<textarea
								className={`${styles.textarea} mono`}
								value={chain.body ?? ''}
								spellCheck={false}
								rows={6}
								onChange={(e) => update({ body: e.target.value })}
							/>
						</label>
					)}
					<label className={styles.field}>
						<span className={styles.label}>Select field from prelude JSON</span>
						<input
							className={`${styles.input} mono`}
							value={chain.select}
							placeholder="campaignId"
							onChange={(e) => update({ select: e.target.value })}
						/>
					</label>
					<label className={styles.field}>
						<span className={styles.label}>Assign into this request body</span>
						<input
							className={`${styles.input} mono`}
							value={chain.assignTo}
							placeholder="campaignIds"
							onChange={(e) => update({ assignTo: e.target.value })}
						/>
					</label>
				</div>
			)}
		</div>
	);
}

/* --------------------------- credential pairs --------------------------- */

function CredentialPairsEditor({
	pairs,
	onChange,
}: {
	pairs: CredentialPair[];
	onChange: (pairs: CredentialPair[]) => void;
}) {
	const update = (id: string, patch: Partial<CredentialPair>) =>
		onChange(pairs.map((pair) => (pair.id === id ? { ...pair, ...patch } : pair)));

	return (
		<div className={styles.field}>
			<span className={styles.label}>Account credential pairs</span>
			<p className={styles.headerHint}>
				Each session + XSRF pair becomes its own endpoint in the run (same URL/body, different
				org/project). Optional labels show up in metrics as “Name · label”.
			</p>
			<div className={styles.pairs}>
				{pairs.map((pair, index) => (
					<div key={pair.id} className={styles.pairCard}>
						<div className={styles.pairHeader}>
							<span className={styles.pairTitle}>Account {index + 1}</span>
							<button
								type="button"
								className={styles.removeBtn}
								aria-label={`Remove account ${index + 1}`}
								onClick={() => onChange(pairs.filter((item) => item.id !== pair.id))}
							>
								✕
							</button>
						</div>
						<label className={styles.field}>
							<span className={styles.label}>Label (optional)</span>
							<input
								className={styles.input}
								value={pair.label ?? ''}
								placeholder="e.g. Insider / BI-SANDBOX"
								onChange={(e) => update(pair.id, { label: e.target.value })}
							/>
						</label>
						<label className={styles.field}>
							<span className={styles.label}>ITERABLE_SESSION</span>
							<input
								className={`${styles.input} mono`}
								value={pair.iterableSession}
								placeholder="Session cookie value"
								autoComplete="off"
								spellCheck={false}
								onChange={(e) => update(pair.id, { iterableSession: e.target.value })}
							/>
						</label>
						<label className={styles.field}>
							<span className={styles.label}>X-XSRF-TOKEN</span>
							<input
								className={`${styles.input} mono`}
								value={pair.xsrfToken}
								placeholder="XSRF token"
								autoComplete="off"
								spellCheck={false}
								onChange={(e) => update(pair.id, { xsrfToken: e.target.value })}
							/>
						</label>
					</div>
				))}
				<button
					type="button"
					className={styles.link}
					onClick={() => onChange([...pairs, blankPair()])}
				>
					+ Add account pair
				</button>
			</div>
		</div>
	);
}

/* ------------------------------ validation ------------------------------ */

function validate(d: EndpointConfig, showBody: boolean): { path: string; message: string }[] {
	const issues: { path: string; message: string }[] = [];
	if (!d.name.trim()) issues.push({ path: 'name', message: 'Name is required.' });
	if (!d.steps && !d.url.trim()) {
		issues.push({ path: 'url', message: 'URL is required.' });
	} else if (!d.steps && !/^https:\/\//i.test(d.url)) {
		issues.push({ path: 'url', message: 'URL must use https://' });
	} else if (!d.steps) {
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

	const pairs = d.credentialPairs ?? [];
	if (pairs.length > 0) {
		const incomplete = pairs.some((pair) => !pair.iterableSession.trim() || !pair.xsrfToken.trim());
		if (incomplete) {
			issues.push({
				path: 'credentialPairs',
				message: 'Each account pair needs both ITERABLE_SESSION and X-XSRF-TOKEN.',
			});
		}
	}

	if (d.chain) {
		if (!d.chain.url.trim()) {
			issues.push({ path: 'chain', message: 'Chain prelude URL is required.' });
		} else if (!/^https:\/\//i.test(d.chain.url)) {
			issues.push({ path: 'chain', message: 'Chain prelude URL must use https://' });
		}
		if (!d.chain.select.trim() || !d.chain.assignTo.trim()) {
			issues.push({
				path: 'chain',
				message: 'Chain select and assignTo fields are required.',
			});
		}
		if (d.chain.method !== 'GET' && d.chain.body?.trim()) {
			try {
				JSON.parse(d.chain.body);
			} catch {
				issues.push({ path: 'chain', message: 'Chain body must be valid JSON.' });
			}
		}
	}
	if (d.steps) {
		const names = new Set<string>();
		for (const step of d.steps) {
			const name = step.name.trim().toLowerCase();
			if (!name || names.has(name) || !step.url.startsWith('https://')) {
				issues.push({
					path: 'steps',
					message: 'Scenario steps need unique names and HTTPS URLs.',
				});
				break;
			}
			names.add(name);
			if (step.method !== 'GET' && step.body?.trim()) {
				try {
					JSON.parse(step.body);
				} catch {
					issues.push({ path: 'steps', message: `Step ${step.name} body must be valid JSON.` });
					break;
				}
			}
		}
	}
	if (d.prelude) {
		if (
			!d.prelude.url.startsWith('https://') ||
			!d.prelude.select.trim() ||
			!d.prelude.assignTo.trim()
		) {
			issues.push({
				path: 'prelude',
				message: 'Scenario prelude needs an HTTPS URL, select, and assignTo.',
			});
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
