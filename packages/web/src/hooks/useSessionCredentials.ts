import { useCallback, useEffect, useState } from 'react';
import type { SessionCredentials } from '../types/domain';

const STORAGE_KEY = 'rll.session';

const EMPTY: SessionCredentials = { iterableSession: '', xsrfToken: '' };

function read(): SessionCredentials {
	try {
		const raw = sessionStorage.getItem(STORAGE_KEY);
		if (!raw) return EMPTY;
		const parsed = JSON.parse(raw) as Partial<SessionCredentials>;
		return {
			iterableSession: parsed.iterableSession ?? '',
			xsrfToken: parsed.xsrfToken ?? '',
		};
	} catch {
		return EMPTY;
	}
}

/**
 * Credentials live ONLY in sessionStorage — never localStorage, never a cookie
 * we set, never persisted to the server beyond the authenticated request. They
 * are cleared on tab close and via `clear()`.
 */
export function useSessionCredentials() {
	const [credentials, setCredentials] = useState<SessionCredentials>(read);

	useEffect(() => {
		try {
			if (credentials.iterableSession || credentials.xsrfToken) {
				sessionStorage.setItem(STORAGE_KEY, JSON.stringify(credentials));
			} else {
				sessionStorage.removeItem(STORAGE_KEY);
			}
		} catch {
			/* storage may be unavailable (private mode) — keep state in memory */
		}
	}, [credentials]);

	const update = useCallback((next: SessionCredentials) => {
		setCredentials(next);
	}, []);

	const clear = useCallback(() => {
		setCredentials(EMPTY);
		try {
			sessionStorage.removeItem(STORAGE_KEY);
		} catch {
			/* noop */
		}
	}, []);

	const isConfigured = credentials.iterableSession.trim().length > 0;

	return { credentials, update, clear, isConfigured };
}
