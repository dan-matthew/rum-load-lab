import { useId, useState } from 'react';
import type { MaskedFieldProps } from '../../types/props';
import styles from './MaskedField.module.css';

/**
 * Masked secret input with show/hide + clear. Never sets autoComplete to a
 * password manager by default (autoComplete="off") since these are ephemeral
 * session secrets stored only in sessionStorage.
 */
export function MaskedField({
	id,
	label,
	value,
	onChange,
	placeholder,
	hint,
	error,
	clearable = true,
	autoComplete = 'off',
}: MaskedFieldProps) {
	const [revealed, setRevealed] = useState(false);
	const hintId = useId();
	const errorId = useId();

	return (
		<div className={styles.field}>
			<label htmlFor={id} className={styles.label}>
				{label}
			</label>

			<div className={`${styles.control} ${error ? styles.invalid : ''}`}>
				<input
					id={id}
					className={`${styles.input} mono`}
					type={revealed ? 'text' : 'password'}
					value={value}
					placeholder={placeholder}
					autoComplete={autoComplete}
					spellCheck={false}
					aria-invalid={error ? true : undefined}
					aria-describedby={
						[hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
					}
					onChange={(e) => onChange(e.target.value)}
				/>

				<div className={styles.actions}>
					<button
						type="button"
						className={styles.iconButton}
						aria-pressed={revealed}
						aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
						onClick={() => setRevealed((v) => !v)}
					>
						{revealed ? 'Hide' : 'Show'}
					</button>
					{clearable && value.length > 0 && (
						<button
							type="button"
							className={styles.iconButton}
							aria-label={`Clear ${label}`}
							onClick={() => onChange('')}
						>
							Clear
						</button>
					)}
				</div>
			</div>

			{hint && !error && (
				<p id={hintId} className={styles.hint}>
					{hint}
				</p>
			)}
			{error && (
				<p id={errorId} className={styles.error} role="alert">
					{error}
				</p>
			)}
		</div>
	);
}
