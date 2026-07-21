import { describe, expect, it } from 'vitest';
import { parseEnv } from '../env.js';
import { RunManager } from './manager.js';
import { createLocalFetch, createMockHttpServer } from '../test/mock-server.js';
import type { EndpointConfig, RunConfig, TrafficConfig } from '../types.js';

function buildConfig(trafficOverrides: Partial<TrafficConfig> = {}): RunConfig {
	const endpoint: EndpointConfig = {
		id: 'e1',
		name: 'Test',
		url: 'https://app.iterable.com/api/test',
		method: 'GET',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'valid', issues: [] },
	};

	return {
		endpoints: [endpoint],
		traffic: {
			durationSeconds: 60,
			totalRequests: 2,
			maxInFlight: 5,
			timeoutMs: 5000,
			jitter: 0,
			...trafficOverrides,
		},
		iterableClient: 'rum-load-lab',
	};
}

describe('RunManager integration', () => {
	it('cancels an active run', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '500',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
		});

		const server = await createMockHttpServer((_req, res) => {
			setTimeout(() => {
				res.writeHead(200);
				res.end('ok');
			}, 100);
		});

		const manager = new RunManager(env);
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;

		try {
			const { runId } = await manager.startRun(buildConfig(), {
				iterableSession: 'session',
				xsrfToken: 'token',
			});

			manager.cancelRun(runId);
			await new Promise((resolve) => setTimeout(resolve, 300));

			const report = manager.getReport(runId);
			expect(report.status).toBe('cancelled');
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});
});
