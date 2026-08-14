import type { CredentialPair, EndpointConfig } from '../types.js';

export function isCompleteCredentialPair(pair: CredentialPair): boolean {
	return Boolean(pair.iterableSession.trim() && pair.xsrfToken.trim());
}

/** True when the endpoint has at least one complete account credential pair. */
export function endpointHasCredentialPairs(endpoint: EndpointConfig): boolean {
	const pairs = endpoint.credentialPairs ?? [];
	return pairs.some(isCompleteCredentialPair);
}

/**
 * Expands endpoints that declare credential pairs into one runnable endpoint
 * per complete pair. Weight is split evenly so the parent endpoint's relative
 * share of traffic is preserved across its accounts.
 */
export function expandCredentialPairs(endpoints: EndpointConfig[]): EndpointConfig[] {
	const expanded: EndpointConfig[] = [];

	for (const endpoint of endpoints) {
		const pairs = (endpoint.credentialPairs ?? []).filter(isCompleteCredentialPair);
		if (pairs.length === 0) {
			expanded.push({ ...endpoint, credentialPairs: undefined });
			continue;
		}

		const share = endpoint.weight / pairs.length;
		for (const [index, pair] of pairs.entries()) {
			const label = pair.label?.trim() || `account ${index + 1}`;
			expanded.push({
				...endpoint,
				id: `${endpoint.id}::${pair.id}`,
				name: `${endpoint.name} · ${label}`,
				weight: share,
				xsrfOverride: pair.xsrfToken.trim(),
				iterableSessionOverride: pair.iterableSession.trim(),
				credentialPairs: undefined,
			});
		}
	}

	return expanded;
}
