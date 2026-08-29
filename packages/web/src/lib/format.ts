/** Small pure formatting helpers shared across views. */

export function hostFromUrl(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return url.replace(/^https?:\/\//, '').split('/')[0] || '—';
	}
}

export function pathFromUrl(url: string): string {
	try {
		const u = new URL(url);
		return u.pathname + u.search;
	} catch {
		return '';
	}
}

export function formatClock(ms: number): string {
	if (!ms) return '—';
	return new Intl.DateTimeFormat(undefined, {
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
	}).format(new Date(ms));
}

export function formatMs(ms: number): string {
	if (ms < 1) return '<1 ms';
	if (ms < 1000) return `${Math.round(ms)} ms`;
	return `${(ms / 1000).toFixed(2)} s`;
}

export function formatDuration(seconds: number): string {
	const s = Math.max(0, Math.round(seconds));
	const m = Math.floor(s / 60);
	const rem = s % 60;
	if (m === 0) return `${rem}s`;
	return `${m}m ${rem.toString().padStart(2, '0')}s`;
}

export function formatCount(n: number): string {
	return new Intl.NumberFormat().format(n);
}

export function formatPercent(fraction: number, digits = 0): string {
	return `${(fraction * 100).toFixed(digits)}%`;
}

/** Derive integer weight percentages across enabled endpoints (sum ≈ 100). */
export function deriveWeightPercents(
	endpoints: { id: string; weight: number; enabled: boolean }[],
): Record<string, number> {
	const enabled = endpoints.filter((e) => e.enabled);
	const total = enabled.reduce((sum, e) => sum + Math.max(0, e.weight), 0);
	const out: Record<string, number> = {};
	for (const e of endpoints) {
		out[e.id] = e.enabled && total > 0 ? Math.round((Math.max(0, e.weight) / total) * 100) : 0;
	}
	return out;
}

export function statusClassColorVar(statusClass: '2xx' | '3xx' | '4xx' | '5xx' | 'error'): string {
	switch (statusClass) {
		case '2xx':
			return 'var(--http-2xx)';
		case '3xx':
			return 'var(--http-3xx)';
		case '4xx':
			return 'var(--http-4xx)';
		case '5xx':
		case 'error':
			return 'var(--http-5xx)';
	}
}
