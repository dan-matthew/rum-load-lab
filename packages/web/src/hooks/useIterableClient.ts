import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_ITERABLE_CLIENT_VALUE, normalizeIterableClient } from '@rum-load-lab/shared';

const STORAGE_KEY = 'rll.iterable-client';

function read(): string {
	try {
		const raw = sessionStorage.getItem(STORAGE_KEY);
		if (!raw) return DEFAULT_ITERABLE_CLIENT_VALUE;
		const normalized = normalizeIterableClient(raw);
		return normalized || DEFAULT_ITERABLE_CLIENT_VALUE;
	} catch {
		return DEFAULT_ITERABLE_CLIENT_VALUE;
	}
}

/** Global Iterable-Client header value — persisted for this browser tab only. */
export function useIterableClient() {
	const [iterableClient, setIterableClient] = useState(read);

	useEffect(() => {
		try {
			const normalized = normalizeIterableClient(iterableClient) || DEFAULT_ITERABLE_CLIENT_VALUE;
			sessionStorage.setItem(STORAGE_KEY, normalized);
		} catch {
			/* storage may be unavailable — keep state in memory */
		}
	}, [iterableClient]);

	const update = useCallback((next: string) => {
		setIterableClient(next);
	}, []);

	const reset = useCallback(() => {
		setIterableClient(DEFAULT_ITERABLE_CLIENT_VALUE);
		try {
			sessionStorage.removeItem(STORAGE_KEY);
		} catch {
			/* noop */
		}
	}, []);

	return { iterableClient, update, reset };
}
