import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { DrawerProps } from '../../types/props';
import styles from './Drawer.module.css';

/**
 * Right-side drawer used for endpoint editing. Traps focus, closes on Escape /
 * overlay click, restores focus to the trigger on close, and locks body scroll.
 */
export function Drawer({ open, title, onClose, footer, width, children }: DrawerProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const previouslyFocused = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (!open) return;
		previouslyFocused.current = document.activeElement as HTMLElement;
		document.body.style.overflow = 'hidden';

		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
			if (e.key === 'Tab') trapFocus(e, panelRef.current);
		};
		document.addEventListener('keydown', onKey);

		// focus first focusable inside the panel
		const first = panelRef.current?.querySelector<HTMLElement>(
			"input, textarea, select, button, [tabindex]:not([tabindex='-1'])",
		);
		first?.focus();

		return () => {
			document.removeEventListener('keydown', onKey);
			document.body.style.overflow = '';
			previouslyFocused.current?.focus();
		};
	}, [open, onClose]);

	if (!open) return null;

	return createPortal(
		<div className={styles.root}>
			<div className={styles.overlay} onClick={onClose} aria-hidden="true" />
			<div
				ref={panelRef}
				className={styles.panel}
				style={width ? { width } : undefined}
				role="dialog"
				aria-modal="true"
				aria-label={title}
			>
				<header className={styles.header}>
					<h2 className={styles.title}>{title}</h2>
					<button type="button" className={styles.close} onClick={onClose} aria-label="Close">
						✕
					</button>
				</header>
				<div className={styles.body}>{children}</div>
				{footer && <footer className={styles.footer}>{footer}</footer>}
			</div>
		</div>,
		document.body,
	);
}

function trapFocus(e: KeyboardEvent, container: HTMLElement | null) {
	if (!container) return;
	const focusable = container.querySelectorAll<HTMLElement>(
		"input, textarea, select, button, a[href], [tabindex]:not([tabindex='-1'])",
	);
	if (focusable.length === 0) return;
	const first = focusable[0];
	const last = focusable[focusable.length - 1];
	if (e.shiftKey && document.activeElement === first) {
		e.preventDefault();
		last.focus();
	} else if (!e.shiftKey && document.activeElement === last) {
		e.preventDefault();
		first.focus();
	}
}
