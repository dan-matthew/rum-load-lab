import { buildRequestAuth } from '../auth/build-request.js';
import {
	DEFAULT_ITERABLE_CLIENT_VALUE,
	ITERABLE_CLIENT_HEADER,
	isIterableClientHeader,
} from '@rum-load-lab/shared';
import { redactSecrets } from '../safety/redact.js';
import { isHostnameAllowed, validateUrl } from '../safety/validation.js';
import type {
	EndpointConfig,
	HttpStatusClass,
	RequestResult,
	SessionCredentials,
} from '../types.js';
import { statusClassFromCode } from './metrics.js';

export interface ExecuteRequestOptions {
	endpoint: EndpointConfig;
	credentials: SessionCredentials;
	iterableClient: string;
	timeoutMs: number;
	allowedHostnames: string[];
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
	requestId?: string;
	now?: () => number;
}

export interface ExecuteRequestResult {
	result: RequestResult;
}

function defaultNow(): number {
	return Date.now();
}

export async function executeRequest(
	options: ExecuteRequestOptions,
): Promise<ExecuteRequestResult> {
	const {
		endpoint,
		credentials,
		iterableClient,
		timeoutMs,
		allowedHostnames,
		fetchImpl = fetch,
		signal,
		requestId = crypto.randomUUID(),
		now = defaultNow,
	} = options;

	const startedAt = now();
	let statusCode: number | null = null;
	let statusClass: HttpStatusClass = 'error';
	let errorMessage: string | undefined;

	try {
		const urlIssues = validateUrl(endpoint.url, allowedHostnames);
		if (urlIssues.some((issue) => issue.severity === 'error')) {
			throw new Error(urlIssues[0]?.message ?? 'Invalid URL');
		}

		const auth = buildRequestAuth(credentials, endpoint);
		const headers = new Headers();
		for (const header of endpoint.headers) {
			const name = header.name.trim();
			if (!name || !header.value.trim() || isIterableClientHeader(name)) continue;
			headers.set(name, header.value);
		}
		headers.set(ITERABLE_CLIENT_HEADER, iterableClient.trim() || DEFAULT_ITERABLE_CLIENT_VALUE);
		headers.set('Cookie', auth.cookie);
		headers.set('X-XSRF-TOKEN', auth.xsrfToken);

		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

		const abortListener = () => controller.abort();
		signal?.addEventListener('abort', abortListener, { once: true });

		try {
			const init: RequestInit = {
				method: endpoint.method,
				headers,
				redirect: 'manual',
				signal: controller.signal,
			};

			if (endpoint.body?.trim() && endpoint.method !== 'GET' && endpoint.method !== 'DELETE') {
				init.body = endpoint.body;
				if (!headers.has('Content-Type')) {
					headers.set('Content-Type', 'application/json');
				}
			}

			let currentUrl = endpoint.url;
			let redirectCount = 0;
			const maxRedirects = 5;

			while (redirectCount <= maxRedirects) {
				const response = await fetchImpl(currentUrl, init);
				statusCode = response.status;
				statusClass = statusClassFromCode(statusCode);

				if (statusCode < 300 || statusCode >= 400) {
					break;
				}

				const location = response.headers.get('location');
				if (!location) {
					break;
				}

				const nextUrl = new URL(location, currentUrl);
				if (nextUrl.protocol !== 'https:') {
					throw new Error('Redirect target must use HTTPS');
				}
				if (!isHostnameAllowed(nextUrl.hostname, allowedHostnames)) {
					throw new Error(`Redirect to disallowed host "${nextUrl.hostname}" blocked`);
				}

				currentUrl = nextUrl.toString();
				redirectCount += 1;
			}
		} finally {
			clearTimeout(timeoutId);
			signal?.removeEventListener('abort', abortListener);
		}
	} catch (error) {
		errorMessage = redactSecrets(error instanceof Error ? error.message : String(error));
		if (error instanceof Error && error.name === 'AbortError') {
			errorMessage = signal?.aborted ? 'Request cancelled' : 'Request timed out';
		}
		statusCode = null;
		statusClass = 'error';
	}

	const completedAt = now();
	const result: RequestResult = {
		id: requestId,
		endpointId: endpoint.id,
		endpointName: endpoint.name,
		method: endpoint.method,
		timestamp: completedAt,
		latencyMs: Math.max(0, completedAt - startedAt),
		statusCode,
		statusClass,
		...(errorMessage ? { errorMessage } : {}),
	};

	return { result };
}
