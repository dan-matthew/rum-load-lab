import type { EmptyStateProps } from '../../types/props';
import styles from './EmptyState.module.css';

/** Centered empty state used for the "no endpoints yet" prompt. */
export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
	return (
		<div className={styles.wrap}>
			{icon && (
				<div className={styles.icon} aria-hidden="true">
					{icon}
				</div>
			)}
			<h3 className={styles.title}>{title}</h3>
			<div className={styles.description}>{description}</div>
			{action && <div className={styles.action}>{action}</div>}
		</div>
	);
}
