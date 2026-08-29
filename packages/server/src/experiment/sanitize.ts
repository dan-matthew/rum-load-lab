import type { EndpointConfig } from '../types.js';

/** Persist request shape only — never cookies, XSRF, or account pairs. */
export function sanitizeEndpointForStore(endpoint: EndpointConfig): EndpointConfig {
	return {
		id: endpoint.id,
		name: endpoint.name,
		url: endpoint.url,
		method: endpoint.method,
		body: endpoint.body,
		headers: endpoint.headers.map((header) => ({
			id: header.id,
			name: header.name,
			value: header.value,
		})),
		chain: endpoint.chain
			? {
					url: endpoint.chain.url,
					method: endpoint.chain.method,
					body: endpoint.chain.body,
					select: endpoint.chain.select,
					assignTo: endpoint.chain.assignTo,
				}
			: undefined,
		prelude: endpoint.prelude
			? {
					url: endpoint.prelude.url,
					method: endpoint.prelude.method,
					body: endpoint.prelude.body,
					select: endpoint.prelude.select,
					assignTo: endpoint.prelude.assignTo,
				}
			: undefined,
		steps: endpoint.steps?.map((step) => ({
			name: step.name,
			url: step.url,
			method: step.method,
			body: step.body,
			required: step.required !== false,
		})),
		weight: endpoint.weight,
		enabled: endpoint.enabled,
		validation: { status: endpoint.validation.status, issues: [] },
	};
}
