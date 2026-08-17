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
});
