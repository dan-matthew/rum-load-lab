import type { BadgeProps } from '../../types/props';
import styles from './Badge.module.css';

/** Compact status pill. Tone conveys meaning; keep text terse. */
export function Badge({ tone = 'neutral', dot = false, children }: BadgeProps) {
	return (
		<span className={`${styles.badge} ${styles[tone]}`}>
			{dot && <span className={styles.dot} aria-hidden="true" />}
			{children}
		</span>
	);
}
