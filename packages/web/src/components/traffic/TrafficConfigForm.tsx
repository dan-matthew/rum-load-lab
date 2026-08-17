import {
	clampTotalRequests,
	formatTrafficSummary,
	getRequestBounds,
} from '../../lib/traffic-bounds';
import { TRAFFIC_LIMITS } from '../../types/domain';
import type { TrafficConfigFormProps } from '../../types/props';
import styles from './TrafficConfigForm.module.css';

export function TrafficConfigForm({ config, onChange, projection }: TrafficConfigFormProps) {
	const bounds = getRequestBounds(config.durationSeconds);

	function updateDuration(durationSeconds: number) {
		const nextDuration = Math.max(5, Math.min(3600, durationSeconds));
		onChange({
			...config,
			durationSeconds: nextDuration,
			totalRequests: clampTotalRequests(config.totalRequests, nextDuration),
		});
	}

	function updateTotal(totalRequests: number) {
		onChange({
			...config,
			totalRequests: clampTotalRequests(totalRequests, config.durationSeconds),
		});
	}

	return (
		<section className={styles.section} aria-label="Traffic configuration">
			<h2>Traffic</h2>
			<p className={styles.projection}>{projection}</p>

			<div className={styles.primary}>
				<label>
					<span>Test duration</span>
					<div className={styles.durationRow}>
						<input
							type="number"
							min={5}
							max={3600}
							value={config.durationSeconds}
							onChange={(event) => updateDuration(Number(event.target.value))}
						/>
						<span className={styles.unit}>seconds</span>
					</div>
				</label>

				<label>
					<span>Total requests during run</span>
					<input
						type="number"
						min={bounds.minTotal}
						max={bounds.maxTotal}
						value={config.totalRequests}
						onChange={(event) => updateTotal(Number(event.target.value))}
					/>
					<span className={styles.hint}>
						Allowed for this duration: {bounds.minTotal}–{bounds.maxTotal} requests (server cap:
						500/hr equivalent)
					</span>
				</label>
			</div>

			<p className={styles.derived}>
				{formatTrafficSummary(config.totalRequests, config.durationSeconds)}
			</p>

			<details className={styles.advanced}>
				<summary>Advanced</summary>
				<div className={styles.grid}>
					<label>
						<span>Maximum in-flight requests</span>
						<input
							type="number"
							min={1}
							max={5}
							value={config.maxInFlight}
							onChange={(event) => onChange({ ...config, maxInFlight: Number(event.target.value) })}
						/>
					</label>
					<label>
						<span>Request timeout (ms) — 0 disables</span>
						<input
							type="number"
							min={0}
							max={TRAFFIC_LIMITS.timeoutMs.max}
							step={1000}
							value={config.timeoutMs}
							onChange={(event) => onChange({ ...config, timeoutMs: Number(event.target.value) })}
						/>
						<span className={styles.hint}>
							{config.timeoutMs > 0
								? `Aborts after ${(config.timeoutMs / 1000).toFixed(0)}s`
								: 'No client-side timeout — requests run until the server responds'}
						</span>
					</label>
					<label className={styles.checkbox}>
						<input
							type="checkbox"
							checked={config.jitter > 0}
							onChange={(event) => onChange({ ...config, jitter: event.target.checked ? 0.15 : 0 })}
						/>
						<span>Enable timing jitter</span>
					</label>
					<label className={styles.checkbox}>
						<input
							type="checkbox"
							checked={Boolean(config.retryTransient)}
							onChange={(event) =>
								onChange({ ...config, retryTransient: event.target.checked })
							}
						/>
						<span>Retry once on 500 / 502 / 503 / 504</span>
					</label>
				</div>
				{config.retryTransient && (
					<p className={styles.hint}>
						Both the failed attempt and the retry are recorded so flakiness stays visible.
					</p>
				)}
			</details>
		</section>
	);
}
