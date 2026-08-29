import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { parseEnv } from './env.js';
import { ExperimentManager } from './experiment/manager.js';
import { openLabDatabase } from './experiment/store.js';

const env = parseEnv({
	NODE_ENV: 'test',
	ALLOWED_HOSTNAMES: 'app.iterable.com',
});

describe('experiment suite API', () => {
	it('accepts grouped controls and persists suite settings', async () => {
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const app = createApp({ env, experimentManager: manager });
		const sessionResponse = await app.request('/api/sessions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'suite' }),
		});
		const { session } = (await sessionResponse.json()) as { session: { id: string } };
		const arms = ['today', '7d'].flatMap((group) => [
			{
				group,
				slug: `control-${group}`,
				role: 'control',
				endpoint: {
					id: `c-${group}`,
					name: `Control ${group}`,
					url: 'https://app.iterable.com/test',
					method: 'POST',
					headers: [],
					weight: 1,
					enabled: true,
					validation: { status: 'valid', issues: [] },
				},
			},
			{
				group,
				slug: `variant-${group}`,
				role: 'variant',
				endpoint: {
					id: `v-${group}`,
					name: `Variant ${group}`,
					url: 'https://app.iterable.com/test',
					method: 'POST',
					headers: [],
					weight: 1,
					enabled: true,
					validation: { status: 'valid', issues: [] },
				},
			},
		]);
		const response = await app.request(`/api/sessions/${session.id}/experiments`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				name: 'all windows',
				roundCount: 1,
				timeoutMs: 1000,
				arms,
				suite: { requestsPerHour: 200, dryRun: true, seed: 'api-seed' },
			}),
		});
		expect(response.status).toBe(201);
		const body = (await response.json()) as {
			experiment: {
				suite: { requestsPerHour: number; seed: string };
				arms: Array<{ group: string }>;
			};
		};
		expect(body.experiment.suite).toMatchObject({ requestsPerHour: 200, seed: 'api-seed' });
		expect(new Set(body.experiment.arms.map((arm) => arm.group))).toEqual(new Set(['today', '7d']));
	});
});

describe('createApp without experiment support', () => {
	it('keeps serving load runs and explains why sessions are unavailable', async () => {
		const app = createApp({ env, experimentManager: null });

		const health = await app.request('/health');
		expect(health.status).toBe(200);

		const sessions = await app.request('/api/sessions');
		expect(sessions.status).toBe(503);
		const sessionsBody = (await sessions.json()) as { error: string };
		expect(sessionsBody.error).toMatch(/node:sqlite/);

		const start = await app.request('/api/experiments/abc/start', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ credentials: { iterableSession: 's', xsrfToken: 'x' } }),
		});
		expect(start.status).toBe(503);
	});
});
