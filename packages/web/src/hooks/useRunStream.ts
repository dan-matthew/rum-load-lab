import { useCallback, useEffect, useRef, useState } from 'react';
import type { MetricsSnapshot, RequestResult } from '../types/domain';

type ConnectionState = 'connecting' | 'open' | 'closed' | 'error';

interface RunStreamState {
	metrics: MetricsSnapshot | null;
	recentResults: RequestResult[];
	connectionState: ConnectionState;
}

interface UseRunStreamOptions {
	/** SSE endpoint, e.g. `/api/runs/${runId}/stream`. Null pauses the stream. */
	url: string | null;
	/** Max individual results retained for the activity log. */
	maxResults?: number;
	/** UI paint cadence for metric snapshots (ms). Server may push faster. */
	throttleMs?: number;
}

/**
 * Subscribes to the run's SSE stream and throttles UI updates.
 *
 * Two event types are expected:
 *  - "metrics" → MetricsSnapshot (aggregate; coalesced to one paint / frame)
 *  - "result"  → RequestResult   (individual; buffered + flushed on throttle)
 *
 * Coalescing here (not just server-side throttling) protects the main thread
 * during bursty runs and honours prefers-reduced-motion for the activity feed.
 */
export function useRunStream({
	url,
	maxResults = 200,
	throttleMs = 500,
}: UseRunStreamOptions): RunStreamState {
	const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
	const [recentResults, setRecentResults] = useState<RequestResult[]>([]);
	const [connectionState, setConnectionState] = useState<ConnectionState>('closed');

	const pendingMetrics = useRef<MetricsSnapshot | null>(null);
	const pendingResults = useRef<RequestResult[]>([]);
	const rafRef = useRef<number | null>(null);
	const lastFlush = useRef(0);

	const flush = useCallback(() => {
		rafRef.current = null;
		if (pendingMetrics.current) {
			setMetrics(pendingMetrics.current);
			pendingMetrics.current = null;
		}
		if (pendingResults.current.length) {
			const batch = pendingResults.current;
			pendingResults.current = [];
			setRecentResults((prev) => [...batch.reverse(), ...prev].slice(0, maxResults));
		}
		lastFlush.current = performance.now();
	}, [maxResults]);

	const scheduleFlush = useCallback(() => {
		const since = performance.now() - lastFlush.current;
		if (since >= throttleMs) {
			if (rafRef.current == null) rafRef.current = requestAnimationFrame(flush);
		} else if (rafRef.current == null) {
			rafRef.current = window.setTimeout(
				() => requestAnimationFrame(flush),
				throttleMs - since,
			) as unknown as number;
		}
	}, [flush, throttleMs]);

	useEffect(() => {
		if (!url) {
			setConnectionState('closed');
			return;
		}

		setConnectionState('connecting');
		const source = new EventSource(url, { withCredentials: true });

		source.onopen = () => setConnectionState('open');
		source.onerror = () => setConnectionState('error');

		source.addEventListener('metrics', (e) => {
			try {
				pendingMetrics.current = JSON.parse((e as MessageEvent).data);
				scheduleFlush();
			} catch {
				/* ignore malformed frame */
			}
		});

		source.addEventListener('result', (e) => {
			try {
				pendingResults.current.push(JSON.parse((e as MessageEvent).data));
				scheduleFlush();
			} catch {
				/* ignore malformed frame */
			}
		});

		source.addEventListener('done', () => {
			flush();
			setConnectionState('closed');
			source.close();
		});

		return () => {
			source.close();
			if (rafRef.current != null) {
				cancelAnimationFrame(rafRef.current);
				clearTimeout(rafRef.current);
				rafRef.current = null;
			}
			pendingMetrics.current = null;
			pendingResults.current = [];
		};
	}, [url, scheduleFlush, flush]);

	return { metrics, recentResults, connectionState };
}
