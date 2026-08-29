import { buildRequestAuth } from '../auth/build-request.js';
import {
	assignJsonField,
	buildScenarioHopIterableClient,
	DEFAULT_ITERABLE_CLIENT_VALUE,
	extractJsonField,
	ITERABLE_CLIENT_HEADER,
	isIterableClientHeader,
} from '@rum-load-lab/shared';
import { redactSecrets } from '../safety/redact.js';
import { isHostnameAllowed, validateUrl } from '../safety/validation.js';
import type {
	EndpointConfig,
	HttpMethod,
	HttpStatusClass,
	RequestResult,
	SessionCredentials,
} from '../types.js';
import { statusClassFromCode } from './metrics.js';

/** Cap captured bodies so large analytics payloads don't blow memory / SSE. */
export const MAX_RESPONSE_BODY_CHARS = 64_000;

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
	preludeLatencyMs?: number;
	primaryLatencyMs?: number;
	outboundRequestCount: number;
	stepResults?: ScenarioStepExecutionResult[];
}

export interface ScenarioStepExecutionResult {
	name: string;
	required: boolean;
	statusCode: number | null;
	statusClass: HttpStatusClass;
	latencyMs: number;
	errorMessage?: string;
	/** Redacted and bounded; consumed by selectors but never persisted. */
	responseBody?: string;
	responseBodyTruncated?: boolean;
}

interface HopSpec {
	url: string;
	method: HttpMethod;
	body?: string;
}

interface HopOutcome {
	statusCode: number | null;
	statusClass: HttpStatusClass;
	rawBody: string;
	latencyMs: number;
}

function defaultNow(): number {
	return Date.now();
}

function captureBody(raw: string): { responseBody: string; responseBodyTruncated?: boolean } {
	const redacted = redactSecrets(raw);
	if (redacted.length <= MAX_RESPONSE_BODY_CHARS) {
		return { responseBody: redacted };
	}
	return {
		responseBody: `${redacted.slice(0, MAX_RESPONSE_BODY_CHARS)}\n…[truncated]`,
		responseBodyTruncated: true,
	};
}

function isSuccessClass(statusClass: HttpStatusClass): boolean {
	return statusClass === '2xx' || statusClass === '3xx';
}

function parseJsonBody(raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch {
		throw new Error('Chained prelude response was not valid JSON');
	}
}

function headersForScenarioHop(headers: Headers, iterableClient: string, hopName: string): Headers {
	const hopHeaders = new Headers(headers);
	hopHeaders.set(
		ITERABLE_CLIENT_HEADER,
		buildScenarioHopIterableClient(iterableClient, hopName),
	);
	return hopHeaders;
}

async function executeHop(options: {
	hop: HopSpec;
	headers: Headers;
	allowedHostnames: string[];
	fetchImpl: typeof fetch;
	signal: AbortSignal;
	now: () => number;
	onOutboundRequest: () => void;
}): Promise<HopOutcome> {
	const { hop, allowedHostnames, fetchImpl, signal, now } = options;
	const hopStarted = now();
	const headers = new Headers(options.headers);

	const urlIssues = validateUrl(hop.url, allowedHostnames);
	if (urlIssues.some((issue) => issue.severity === 'error')) {
		throw new Error(urlIssues[0]?.message ?? 'Invalid URL');
	}

	const init: RequestInit = {
		method: hop.method,
		headers,
		redirect: 'manual',
		signal,
	};

	if (hop.body?.trim() && hop.method !== 'GET' && hop.method !== 'DELETE') {
		init.body = hop.body;
		if (!headers.has('Content-Type')) {
			headers.set('Content-Type', 'application/json');
		}
	}

	let currentUrl = hop.url;
	let redirectCount = 0;
	const maxRedirects = 5;
	let finalResponse: Response | null = null;
	let statusCode: number | null = null;
	let statusClass: HttpStatusClass = 'error';

	while (redirectCount <= maxRedirects) {
		options.onOutboundRequest();
		const response = await fetchImpl(currentUrl, init);
		statusCode = response.status;
		statusClass = statusClassFromCode(statusCode);

		if (statusCode < 300 || statusCode >= 400) {
			finalResponse = response;
			break;
		}

		const location = response.headers.get('location');
		if (!location) {
			finalResponse = response;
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

	const rawBody = finalResponse ? await finalResponse.text() : '';
	return { statusCode, statusClass, rawBody, latencyMs: Math.max(0, now() - hopStarted) };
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
	let responseBody: string | undefined;
	let responseBodyTruncated: boolean | undefined;
	let preludeLatencyMs: number | undefined;
	let primaryLatencyMs: number | undefined;
	let outboundRequestCount = 0;
	let stepResults: ScenarioStepExecutionResult[] | undefined;

	try {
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
		// timeoutMs <= 0 means "no client-side deadline" — some analytics queries
		// legitimately run for minutes and we'd rather record the real latency.
		const timeoutId =
			timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

		const abortListener = () => controller.abort();
		signal?.addEventListener('abort', abortListener, { once: true });

		try {
			if (endpoint.steps?.length) {
				let extracted: unknown[] | undefined;
				if (endpoint.prelude) {
					const prelude = await executeHop({
						hop: {
							url: endpoint.prelude.url,
							method: endpoint.prelude.method,
							body: endpoint.prelude.body,
						},
						headers: headersForScenarioHop(headers, iterableClient, 'prelude'),
						allowedHostnames,
						fetchImpl,
						signal: controller.signal,
						now,
						onOutboundRequest: () => {
							outboundRequestCount += 1;
						},
					});
					preludeLatencyMs = prelude.latencyMs;
					if (!isSuccessClass(prelude.statusClass) || prelude.statusCode === null) {
						statusCode = prelude.statusCode;
						statusClass = prelude.statusClass;
						const captured = prelude.rawBody ? captureBody(prelude.rawBody) : undefined;
						responseBody = captured?.responseBody;
						responseBodyTruncated = captured?.responseBodyTruncated;
						errorMessage = `Scenario prelude failed (${prelude.statusCode ?? 'network error'})`;
					} else {
						extracted = extractJsonField(
							parseJsonBody(prelude.rawBody || 'null'),
							endpoint.prelude.select,
						);
					}
				}

				if (!errorMessage) {
					const fanoutStarted = now();
					stepResults = await Promise.all(
						endpoint.steps.map(async (step): Promise<ScenarioStepExecutionResult> => {
							const stepStarted = now();
							try {
								const body =
									extracted === undefined || step.method === 'GET' || step.method === 'DELETE'
										? step.body
										: assignJsonField(step.body, endpoint.prelude!.assignTo, extracted);
								const outcome = await executeHop({
									hop: { url: step.url, method: step.method, body },
									headers: headersForScenarioHop(headers, iterableClient, step.name),
									allowedHostnames,
									fetchImpl,
									signal: controller.signal,
									now,
									onOutboundRequest: () => {
										outboundRequestCount += 1;
									},
								});
								const captured = outcome.rawBody ? captureBody(outcome.rawBody) : undefined;
								const failed =
									outcome.statusCode === null || !isSuccessClass(outcome.statusClass);
								return {
									name: step.name,
									required: step.required !== false,
									statusCode: outcome.statusCode,
									statusClass: outcome.statusClass,
									latencyMs: outcome.latencyMs,
									...(failed
										? { errorMessage: `Step failed (${outcome.statusCode ?? 'network error'})` }
										: {}),
									...(captured?.responseBody !== undefined
										? { responseBody: captured.responseBody }
										: {}),
									...(captured?.responseBodyTruncated
										? { responseBodyTruncated: true }
										: {}),
								};
							} catch (error) {
								let message = redactSecrets(error instanceof Error ? error.message : String(error));
								if (error instanceof Error && error.name === 'AbortError') {
									message = signal?.aborted ? 'Request cancelled' : 'Request timed out';
								}
								return {
									name: step.name,
									required: step.required !== false,
									statusCode: null,
									statusClass: 'error',
									latencyMs: Math.max(0, now() - stepStarted),
									errorMessage: message,
								};
							}
						}),
					);
					primaryLatencyMs = Math.max(0, now() - fanoutStarted);
					const requiredFailure = stepResults.find(
						(step) =>
							step.required &&
							(step.statusCode === null || !isSuccessClass(step.statusClass)),
					);
					const representative =
						requiredFailure ??
						stepResults.find(
							(step) =>
								step.required &&
								step.statusCode !== null &&
								isSuccessClass(step.statusClass),
						) ??
						stepResults.find(
							(step) => step.statusCode !== null && isSuccessClass(step.statusClass),
						) ??
						stepResults[0];
					statusCode = representative?.statusCode ?? null;
					statusClass = representative?.statusClass ?? 'error';
					responseBody = stepResults[0]?.responseBody;
					responseBodyTruncated = stepResults[0]?.responseBodyTruncated;
					if (requiredFailure) {
						errorMessage = `Required scenario step "${requiredFailure.name}" failed: ${
							requiredFailure.errorMessage ?? requiredFailure.statusCode ?? 'unknown error'
						}`;
					}
				}
			} else {
				let primaryBody = endpoint.body;
				if (endpoint.chain) {
				const prelude = await executeHop({
					hop: {
						url: endpoint.chain.url,
						method: endpoint.chain.method,
						body: endpoint.chain.body,
					},
					headers,
					allowedHostnames,
					fetchImpl,
					signal: controller.signal,
					now,
					onOutboundRequest: () => {
						outboundRequestCount += 1;
					},
				});
				preludeLatencyMs = prelude.latencyMs;

				if (!isSuccessClass(prelude.statusClass) || prelude.statusCode === null) {
					statusCode = prelude.statusCode;
					statusClass = prelude.statusClass;
					const captured = prelude.rawBody ? captureBody(prelude.rawBody) : undefined;
					responseBody = captured?.responseBody;
					responseBodyTruncated = captured?.responseBodyTruncated;
					errorMessage = `Chained prelude failed (${prelude.statusCode ?? 'network error'})`;
				} else {
					const extracted = extractJsonField(
						parseJsonBody(prelude.rawBody || 'null'),
						endpoint.chain.select,
					);
					primaryBody = assignJsonField(primaryBody, endpoint.chain.assignTo, extracted);
				}
				}

				if (!errorMessage) {
					const primary = await executeHop({
						hop: {
							url: endpoint.url,
							method: endpoint.method,
							body: primaryBody,
						},
						headers,
						allowedHostnames,
						fetchImpl,
						signal: controller.signal,
						now,
						onOutboundRequest: () => {
							outboundRequestCount += 1;
						},
					});
					primaryLatencyMs = primary.latencyMs;
					statusCode = primary.statusCode;
					statusClass = primary.statusClass;
					if (primary.rawBody.length > 0) {
						const captured = captureBody(primary.rawBody);
						responseBody = captured.responseBody;
						responseBodyTruncated = captured.responseBodyTruncated;
					}
				}
			}
		} finally {
			if (timeoutId !== undefined) clearTimeout(timeoutId);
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
		...(responseBody !== undefined ? { responseBody } : {}),
		...(responseBodyTruncated ? { responseBodyTruncated: true } : {}),
	};

	return {
		result,
		preludeLatencyMs,
		primaryLatencyMs,
		outboundRequestCount,
		stepResults,
	};
}
