import { forwardRef } from 'react';
import type { ButtonProps } from '../../types/props';
import styles from './Button.module.css';

/**
 * Single button primitive. Variants map to intent, not color-for-color's-sake.
 * `loading` keeps the button width stable and marks aria-busy for AT.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
	{
		variant = 'secondary',
		size = 'md',
		loading = false,
		iconStart,
		iconEnd,
		fullWidth = false,
		className,
		children,
		disabled,
		...rest
	},
	ref,
) {
	const classes = [
		styles.button,
		styles[variant],
		styles[size],
		fullWidth ? styles.fullWidth : '',
		loading ? styles.loading : '',
		className ?? '',
	]
		.filter(Boolean)
		.join(' ');

	return (
		<button
			ref={ref}
			className={classes}
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			{...rest}
		>
			{loading && <span className={styles.spinner} aria-hidden="true" />}
			{!loading && iconStart && (
				<span className={styles.icon} aria-hidden="true">
					{iconStart}
				</span>
			)}
			<span className={styles.label}>{children}</span>
			{!loading && iconEnd && (
				<span className={styles.icon} aria-hidden="true">
					{iconEnd}
				</span>
			)}
		</button>
	);
});
