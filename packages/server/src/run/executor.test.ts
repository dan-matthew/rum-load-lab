import { describe, expect, it } from 'vitest';
import { executeRequest } from './executor.js';
import { createLocalFetch, createMockHttpServer } from '../test/mock-server.js';
import type { EndpointConfig } from '../types.js';

const endpoint: EndpointConfig = {
	id: 'e1',
	name: 'Test',
	url: 'https://app.iterable.com/api/test',
	method: 'GET',
	headers: [{ id: 'h1', name: 'Accept', value: 'application/json' }],
	weight: 1,
	enabled: true,
	validation: { status: 'valid', issues: [] },
};

const credentials = {
	iterableSession: 'session-token',
	xsrfToken: 'xsrf-token',
};

describe('executeRequest', () => {
	it('sends auth cookie and xsrf header', async () => {
		let cookieHeader = '';
		let xsrfHeader = '';
		let iterableClientHeader = '';

		const server = await createMockHttpServer((req, res) => {
			cookieHeader = req.headers.cookie ?? '';
			xsrfHeader = String(req.headers['x-xsrf-token'] ?? '');
			iterableClientHeader = String(req.headers['iterable-client'] ?? '');
			res.writeHead(200);
			res.end('ok');
		});

		const { result } = await executeRequest({
			endpoint,
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(cookieHeader).toContain('ITERABLE_SESSION=session-token');
		expect(cookieHeader).toContain('XSRF-TOKEN=xsrf-token');
		expect(xsrfHeader).toBe('xsrf-token');
		expect(iterableClientHeader).toBe('rum-load-lab');
		expect(result.statusCode).toBe(200);
		expect(result.statusClass).toBe('2xx');
	});

	it('ignores Iterable-Client in endpoint headers', async () => {
		let iterableClientHeader = '';

		const server = await createMockHttpServer((req, res) => {
			iterableClientHeader = String(req.headers['iterable-client'] ?? '');
			res.writeHead(200);
			res.end('ok');
		});

		const { result } = await executeRequest({
			endpoint: {
				...endpoint,
				headers: [
					...endpoint.headers,
					{ id: 'h2', name: 'Iterable-Client', value: 'override-attempt' },
				],
			},
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(iterableClientHeader).toBe('rum-load-lab');
		expect(result.statusCode).toBe(200);
	});

	it('times out slow responses', async () => {
		const server = await createMockHttpServer((_req, res) => {
			setTimeout(() => {
				res.writeHead(200);
				res.end('slow');
			}, 200);
		});

		const { result } = await executeRequest({
			endpoint,
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 50,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(result.statusCode).toBeNull();
		expect(result.statusClass).toBe('error');
		expect(result.errorMessage).toMatch(/timed out/i);
	});

	it('blocks redirects to disallowed hosts', async () => {
		const server = await createMockHttpServer((_req, res) => {
			res.writeHead(302, { Location: 'https://evil.example.com/steal' });
			res.end();
		});

		const { result } = await executeRequest({
			endpoint,
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(result.statusClass).toBe('error');
		expect(result.errorMessage).toMatch(/disallowed host/i);
	});

	it('follows redirects to allowed hosts', async () => {
		const server = await createMockHttpServer((req, res) => {
			if (req.url === '/api/test') {
				res.writeHead(302, {
					Location: 'https://app.iterable.com/api/final',
				});
				res.end();
				return;
			}
			res.writeHead(200);
			res.end('ok');
		});

		const { result } = await executeRequest({
			endpoint,
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(result.statusCode).toBe(200);
		expect(result.statusClass).toBe('2xx');
	});

	it('captures success and error response bodies', async () => {
		const server = await createMockHttpServer((req, res) => {
			if (req.url?.includes('fail')) {
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.end('{"error":"boom"}');
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end('{"ok":true,"value":42}');
		});

		const ok = await executeRequest({
			endpoint,
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		const fail = await executeRequest({
			endpoint: { ...endpoint, url: 'https://app.iterable.com/api/fail' },
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(ok.result.responseBody).toBe('{"ok":true,"value":42}');
		expect(fail.result.statusCode).toBe(500);
		expect(fail.result.responseBody).toBe('{"error":"boom"}');
	});

	it('feeds prelude response fields into the primary body as one timed unit', async () => {
		const seen: string[] = [];
		let primaryBody = '';

		const server = await createMockHttpServer((req, res) => {
			seen.push(req.url ?? '');
			if (req.url?.includes('campaigns-for-metrics')) {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify([{ campaignId: 11 }, { campaignId: 22 }]));
				return;
			}
			const chunks: Buffer[] = [];
			req.on('data', (chunk) => chunks.push(chunk as Buffer));
			req.on('end', () => {
				primaryBody = Buffer.concat(chunks).toString('utf8');
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end('{"ok":true}');
			});
		});

		const { result } = await executeRequest({
			endpoint: {
				...endpoint,
				method: 'POST',
				url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
				body: '{"campaignIds":[],"timeseries":false}',
				chain: {
					url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
					method: 'POST',
					body: '{"includeNoMetrics":false}',
					select: 'campaignId',
					assignTo: 'campaignIds',
				},
			},
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(seen.some((url) => url.includes('campaigns-for-metrics'))).toBe(true);
		expect(seen.some((url) => url.includes('aggregate-highlevel-metrics'))).toBe(true);
		expect(JSON.parse(primaryBody).campaignIds).toEqual([11, 22]);
		expect(result.statusCode).toBe(200);
		expect(result.responseBody).toBe('{"ok":true}');
	});

	it('records prelude and primary hop latencies for chained requests', async () => {
		const server = await createMockHttpServer((req, res) => {
			const delay = req.url?.includes('campaigns-for-metrics') ? 40 : 25;
			setTimeout(() => {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(req.url?.includes('campaigns-for-metrics') ? '[{"campaignId":1}]' : '{"ok":true}');
			}, delay);
		});

		const executed = await executeRequest({
			endpoint: {
				...endpoint,
				method: 'POST',
				url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
				body: '{"campaignIds":[]}',
				chain: {
					url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
					method: 'POST',
					body: '{}',
					select: 'campaignId',
					assignTo: 'campaignIds',
				},
			},
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(executed.preludeLatencyMs).toBeGreaterThanOrEqual(30);
		expect(executed.primaryLatencyMs).toBeGreaterThanOrEqual(15);
		expect(executed.result.latencyMs).toBeGreaterThanOrEqual(
			(executed.preludeLatencyMs ?? 0) + (executed.primaryLatencyMs ?? 0),
		);
	});

	it('fails the unit when the chained prelude is not 2xx', async () => {
		let primaryHits = 0;
		const server = await createMockHttpServer((req, res) => {
			if (req.url?.includes('campaigns-for-metrics')) {
				res.writeHead(500, { 'Content-Type': 'application/json' });
				res.end('{"error":"prelude"}');
				return;
			}
			primaryHits += 1;
			res.writeHead(200);
			res.end('should-not-run');
		});

		const { result } = await executeRequest({
			endpoint: {
				...endpoint,
				method: 'POST',
				url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
				body: '{"campaignIds":[]}',
				chain: {
					url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
					method: 'POST',
					body: '{}',
					select: 'campaignId',
					assignTo: 'campaignIds',
				},
			},
			credentials,
			iterableClient: 'rum-load-lab',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});

		await server.close();

		expect(primaryHits).toBe(0);
		expect(result.statusCode).toBe(500);
		expect(result.errorMessage).toMatch(/prelude failed/i);
	});

	it('runs a scenario prelude once, injects every step, and fans out concurrently', async () => {
		let preludeHits = 0;
		const stepBodies = new Map<string, string>();
		const stepStarted: number[] = [];
		const clients = new Set<string>();
		const server = await createMockHttpServer((req, res) => {
			clients.add(String(req.headers['iterable-client'] ?? ''));
			if (req.url?.includes('campaigns-for-metrics')) {
				preludeHits += 1;
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end('[{"campaignId":11},{"campaignId":22}]');
				return;
			}
			stepStarted.push(Date.now());
			const chunks: Buffer[] = [];
			req.on('data', (chunk) => chunks.push(chunk as Buffer));
			req.on('end', () => {
				stepBodies.set(req.url ?? '', Buffer.concat(chunks).toString('utf8'));
				setTimeout(() => {
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ path: req.url, value: 42 }));
				}, 70);
			});
		});

		const executed = await executeRequest({
			endpoint: {
				...endpoint,
				name: 'Health scenario',
				method: 'POST',
				prelude: {
					url: 'https://app.iterable.com/analyticsv2/campaigns-for-metrics',
					method: 'POST',
					body: '{}',
					select: 'campaignId',
					assignTo: 'campaignIds',
				},
				steps: ['table', 'timeseries', 'previous'].map((name) => ({
					name,
					url: `https://app.iterable.com/analyticsv2/${name}`,
					method: 'POST' as const,
					body: '{"campaignIds":[]}',
				})),
			},
			credentials,
			iterableClient: 'rum-load-lab-scenario',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});
		await server.close();

		expect(preludeHits).toBe(1);
		expect(stepBodies.size).toBe(3);
		for (const body of stepBodies.values()) {
			expect(JSON.parse(body).campaignIds).toEqual([11, 22]);
		}
		expect(Math.max(...stepStarted) - Math.min(...stepStarted)).toBeLessThan(50);
		expect(executed.stepResults?.map((step) => step.name)).toEqual([
			'table',
			'timeseries',
			'previous',
		]);
		expect(executed.outboundRequestCount).toBe(4);
		expect(executed.result.latencyMs).toBeLessThan(
			executed.stepResults!.reduce((sum, step) => sum + step.latencyMs, 0),
		);
		expect(clients).toEqual(
			new Set([
				'rum-load-lab-scenario-prelude',
				'rum-load-lab-scenario-table',
				'rum-load-lab-scenario-timeseries',
				'rum-load-lab-scenario-previous',
			]),
		);
	});

	it('fails a scenario arm when any required step fails', async () => {
		const server = await createMockHttpServer((req, res) => {
			const failed = req.url?.includes('/previous');
			res.writeHead(failed ? 500 : 200, { 'Content-Type': 'application/json' });
			res.end(failed ? '{"error":"boom"}' : '{"ok":true}');
		});
		const executed = await executeRequest({
			endpoint: {
				...endpoint,
				method: 'POST',
				steps: ['table', 'previous'].map((name) => ({
					name,
					url: `https://app.iterable.com/${name}`,
					method: 'POST' as const,
					body: '{}',
				})),
			},
			credentials,
			iterableClient: 'rum-load-lab-scenario',
			timeoutMs: 5000,
			allowedHostnames: ['app.iterable.com'],
			fetchImpl: createLocalFetch(server.baseUrl),
		});
		await server.close();

		expect(executed.result.statusCode).toBe(500);
		expect(executed.result.errorMessage).toMatch(/required scenario step "previous"/i);
		expect(executed.stepResults?.find((step) => step.name === 'table')?.statusCode).toBe(200);
	});
});
