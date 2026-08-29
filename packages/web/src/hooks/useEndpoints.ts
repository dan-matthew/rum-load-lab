import { useMemo, useState } from 'react';
import type { CredentialPair, EndpointConfig, ValidationIssue } from '../types/domain';
import { withCredentialPairs } from '../lib/import-config';

function createId(): string {
	return crypto.randomUUID();
}

export function createEndpoint(): EndpointConfig {
	return {
		id: createId(),
		name: 'New endpoint',
		url: '',
		method: 'POST',
		body: '{\n  \n}',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'invalid', issues: [] },
	};
}

function validateEndpoint(endpoint: EndpointConfig): ValidationIssue[] {
	const issues: ValidationIssue[] = [];
	if (!endpoint.name.trim()) {
		issues.push({ path: 'name', message: 'Name is required', severity: 'error' });
	}
	if (!endpoint.url.trim()) {
		issues.push({ path: 'url', message: 'URL is required', severity: 'error' });
	} else if (!endpoint.url.startsWith('https://')) {
		issues.push({ path: 'url', message: 'URL must use HTTPS', severity: 'error' });
	}
	if (endpoint.method !== 'GET' && endpoint.body?.trim()) {
		try {
			JSON.parse(endpoint.body);
		} catch {
			issues.push({ path: 'body', message: 'Body must be valid JSON', severity: 'error' });
		}
	}
	if (endpoint.chain) {
		if (!endpoint.chain.url.trim() || !endpoint.chain.url.startsWith('https://')) {
			issues.push({
				path: 'chain.url',
				message: 'Chain prelude URL must use HTTPS',
				severity: 'error',
			});
		}
		if (!endpoint.chain.select.trim() || !endpoint.chain.assignTo.trim()) {
			issues.push({
				path: 'chain',
				message: 'Chain select and assignTo fields are required',
				severity: 'error',
			});
		}
	}
	const pairs = endpoint.credentialPairs ?? [];
	if (
		pairs.some((pair) => !pair.iterableSession.trim() || !pair.xsrfToken.trim())
	) {
		issues.push({
			path: 'credentialPairs',
			message: 'Each account pair needs both ITERABLE_SESSION and X-XSRF-TOKEN',
			severity: 'error',
		});
	}
	return issues;
}

export function useEndpoints() {
	const [endpoints, setEndpoints] = useState<EndpointConfig[]>([]);
	const [editingId, setEditingId] = useState<string | null>(null);

	const issues = useMemo(
		() => endpoints.flatMap((endpoint) => validateEndpoint(endpoint)),
		[endpoints],
	);

	const weightPercents = useMemo(() => {
		const enabled = endpoints.filter((endpoint) => endpoint.enabled);
		const total = enabled.reduce((sum, endpoint) => sum + endpoint.weight, 0);
		return Object.fromEntries(
			enabled.map((endpoint) => [endpoint.id, total ? (endpoint.weight / total) * 100 : 0]),
		);
	}, [endpoints]);

	return {
		endpoints,
		editingId,
		issues,
		weightPercents,
		setEditingId,
		addEndpoint: () => {
			const endpoint = createEndpoint();
			setEndpoints((prev) => [...prev, endpoint]);
			setEditingId(endpoint.id);
		},
		saveEndpoint: (endpoint: EndpointConfig) => {
			setEndpoints((prev) => {
				const exists = prev.some((item) => item.id === endpoint.id);
				return exists
					? prev.map((item) => (item.id === endpoint.id ? endpoint : item))
					: [...prev, endpoint];
			});
			setEditingId(null);
		},
		duplicateEndpoint: (id: string) => {
			const source = endpoints.find((endpoint) => endpoint.id === id);
			if (!source) return;
			const copy: EndpointConfig = {
				...source,
				id: createId(),
				name: `${source.name} copy`,
				credentialPairs: source.credentialPairs?.map((pair) => ({
					...pair,
					id: createId(),
				})),
			};
			setEndpoints((prev) => [...prev, copy]);
		},
		deleteEndpoint: (id: string) => {
			setEndpoints((prev) => prev.filter((endpoint) => endpoint.id !== id));
		},
		toggleEnabled: (id: string, enabled: boolean) => {
			setEndpoints((prev) =>
				prev.map((endpoint) => (endpoint.id === id ? { ...endpoint, enabled } : endpoint)),
			);
		},
		reorder: (fromIndex: number, toIndex: number) => {
			setEndpoints((prev) => {
				const next = [...prev];
				const [item] = next.splice(fromIndex, 1);
				next.splice(toIndex, 0, item);
				return next;
			});
		},
		/** Replace the full endpoint list (e.g. JSON import). */
		replaceEndpoints: (next: EndpointConfig[]) => {
			setEndpoints(next);
			setEditingId(null);
		},
		/** Attach the same account pairs to every endpoint. */
		applyCredentialPairs: (pairs: CredentialPair[]) => {
			setEndpoints((prev) => withCredentialPairs(prev, pairs));
		},
	};
}
