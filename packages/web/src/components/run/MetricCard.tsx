import type { MetricCardProps } from '../../types/props';
import styles from './MetricCard.module.css';

/** Single KPI tile with an optional sparkline. Big tabular numerals. */
export function MetricCard({ label, value, sublabel, tone = 'neutral', spark }: MetricCardProps) {
	return (
		<div className={styles.card} data-tone={tone}>
			<span className={styles.label}>{label}</span>
			<span className={`${styles.value} numeric`}>{value}</span>
			{sublabel && <span className={styles.sublabel}>{sublabel}</span>}
			{spark && spark.length > 1 && <Sparkline data={spark} />}
		</div>
	);
}

function Sparkline({ data }: { data: number[] }) {
	const w = 100;
	const h = 24;
	const max = Math.max(...data, 1);
	const min = Math.min(...data, 0);
	const range = max - min || 1;
	const step = w / (data.length - 1);
	const points = data.map((v, i) => `${i * step},${h - ((v - min) / range) * h}`).join(' ');

	return (
		<svg
			className={styles.spark}
			viewBox={`0 0 ${w} ${h}`}
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			<polyline
				points={points}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinejoin="round"
				strokeLinecap="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}
