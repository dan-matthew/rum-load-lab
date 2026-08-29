import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { formatMs } from '../../lib/format';
import type { ArmSample, ExperimentArm, ExperimentDetail } from '../../types/domain';
import overlay from '../report/RequestDetailModal.module.css';
import styles from './SessionsPanel.module.css';

export interface ArmInspectTarget {
	armId: string;
	targetId: string | null;
}

function displayValue(value: unknown): string {
	if (value === undefined || value === null) return '—';
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	if (typeof value === 'string') return value;
	return JSON.stringify(value);
}

function sampleFailed(sample: ArmSample): boolean {
	return Boolean(
		sample.errorMessage || sample.statusClass === 'error' || sample.statusClass === '5xx',
	);
}

export function ArmSampleDetailModal({
	experiment,
	inspect,
	onClose,
}: {
	experiment: ExperimentDetail;
	inspect: ArmInspectTarget | null;
	onClose: () => void;
}) {
	const arm = inspect ? experiment.arms.find((item) => item.id === inspect.armId) : undefined;
	const sample = inspect
		? experiment.rounds
				.flatMap((round) => round.samples)
				.find((item) => item.armId === inspect.armId && item.targetId === inspect.targetId)
		: undefined;
	const running = experiment.status === 'running' || experiment.status === 'cancelling';
	const targetLabel =
		sample?.targetLabel ??
		experiment.targets.find((target) => target.id === inspect?.targetId)?.label ??
		null;

	useEffect(() => {
		if (!inspect) return;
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
	}, [inspect, onClose]);

	if (!inspect || !arm) return null;

	const failed = sample ? sampleFailed(sample) : false;
	const expectedSteps = expectedStepNames(experiment, arm);

	return createPortal(
		<div className={overlay.overlay} role="presentation" data-modal-open="true" onClick={onClose}>
			<div
				className={overlay.modal}
				role="dialog"
				aria-modal="true"
				aria-labelledby="arm-sample-title"
				onClick={(event) => event.stopPropagation()}
			>
				<header className={overlay.header}>
					<div>
						<h2 id="arm-sample-title">{arm.slug}</h2>
						<p className={overlay.meta}>
							<Badge tone={arm.role === 'control' ? 'info' : 'neutral'}>{arm.role}</Badge>
							{experiment.suite ? ` · ${arm.group}` : ''}
							{targetLabel ? ` · ${targetLabel}` : ''}
							{' · '}
							<span className={styles.mono}>{arm.iterableClient}</span>
						</p>
					</div>
					<Button variant="ghost" onClick={onClose}>
						Close
					</Button>
				</header>

				{!sample && running && (
					<p className={styles.inProgress}>
						In progress. Leave this open — it updates when the visit finishes.
					</p>
				)}
				{!sample && !running && <p className={styles.hint}>This visit never recorded a sample.</p>}

				{sample && (
					<>
						<p className={overlay.meta}>
							wall {formatMs(sample.latencyMs)} · {sample.outboundRequestCount} request
							{sample.outboundRequestCount === 1 ? '' : 's'}
							{sample.statusCode != null && (
								<>
									{' · '}
									<span className={failed ? overlay.bad : overlay.ok}>{sample.statusCode}</span>
								</>
							)}
						</p>
						{sample.errorMessage && (
							<div className={overlay.errorBox} role="alert">
								<strong>Error</strong>
								<pre>{sample.errorMessage}</pre>
							</div>
						)}
						{sample.preludeLatencyMs !== null && (
							<div className={styles.step}>
								<strong>prelude</strong>{' '}
								<span className={styles.mono}>{formatMs(sample.preludeLatencyMs)}</span>
							</div>
						)}
						{sample.steps.map((step) => {
							const stepFailed = Boolean(
								step.errorMessage ||
								step.statusClass === 'error' ||
								step.statusClass === '5xx' ||
								(step.statusCode != null && step.statusCode >= 400),
							);
							return (
								<div key={step.name} className={styles.step}>
									<strong>{step.name}</strong>
									{step.required ? '' : ' (optional)'}{' '}
									<span className={styles.mono}>{formatMs(step.latencyMs)}</span>{' '}
									<span className={stepFailed ? overlay.bad : overlay.ok}>
										{step.statusCode ?? step.statusClass}
									</span>
									{Object.entries(step.selected).map(([label, value]) => (
										<span key={label}>
											{' '}
											· {label}: {displayValue(value)}
										</span>
									))}
									{step.errorMessage && (
										<div className={overlay.errorBox} role="alert">
											<pre>{step.errorMessage}</pre>
										</div>
									)}
								</div>
							);
						})}
						{experiment.selectors.map((selector) => (
							<p key={selector.label} className={overlay.meta}>
								{selector.label}: {displayValue(sample.selected[selector.label])}
							</p>
						))}
					</>
				)}

				{!sample && expectedSteps.length > 0 && (
					<ul className={styles.armList}>
						{expectedSteps.map((name) => (
							<li key={name}>{name}</li>
						))}
					</ul>
				)}
			</div>
		</div>,
		document.body,
	);
}

function expectedStepNames(experiment: ExperimentDetail, arm: ExperimentArm): string[] {
	for (const round of experiment.rounds) {
		const sample = round.samples.find((item) => item.armId === arm.id);
		if (sample?.steps.length) return sample.steps.map((step) => step.name);
	}
	return [];
}
