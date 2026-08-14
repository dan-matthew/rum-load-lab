import type { EndpointConfig, SessionCredentials } from '../types.js';

export function buildRequestAuth(
	credentials: SessionCredentials,
	endpoint: EndpointConfig,
): { cookie: string; xsrfToken: string } {
	const session = (endpoint.iterableSessionOverride ?? credentials.iterableSession).trim();
	if (!session) {
		throw new Error('Missing ITERABLE_SESSION credential');
	}

	const xsrfToken = (endpoint.xsrfOverride ?? credentials.xsrfToken).trim();
	if (!xsrfToken) {
		throw new Error('Missing XSRF token');
	}

	return {
		cookie: `ITERABLE_SESSION=${session}; XSRF-TOKEN=${xsrfToken}`,
		xsrfToken,
	};
}
