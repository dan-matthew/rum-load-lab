import { describe, expect, it } from 'vitest';
import { parseEnv } from '../env.js';
import { ExperimentManager, ExperimentValidationError, outboundRequestsPerArm } from './manager.js';
import { openLabDatabase } from './store.js';
import { createLocalFetch, createMockHttpServer } from '../test/mock-server.js';
import type { EndpointConfig } from '../types.js';

function endpoint(
	overrides: Partial<EndpointConfig> & Pick<EndpointConfig, 'id' | 'name' | 'url'>,
): EndpointConfig {
	return {
		method: 'POST',
		body: '{"campaignIds":[]}',
		headers: [],
		weight: 1,
		enabled: true,
		validation: { status: 'valid', issues: [] },
		...overrides,
	};
}

describe('ExperimentManager', () => {
	it('counts every underlying prelude and scenario step', () => {
		expect(
			outboundRequestsPerArm(
				endpoint({
					id: 'chain',
					name: 'chain',
					url: 'https://app.iterable.com/primary',
					chain: {
						url: 'https://app.iterable.com/prelude',
						method: 'POST',
						select: 'campaignId',
						assignTo: 'campaignIds',
					},
				}),
			),
		).toBe(2);
		expect(
			outboundRequestsPerArm(
				endpoint({
					id: 'scenario',
					name: 'scenario',
					url: 'https://app.iterable.com/table',
					prelude: {
						url: 'https://app.iterable.com/prelude',
						method: 'POST',
						select: 'campaignId',
						assignTo: 'campaignIds',
					},
					steps: ['table', 'timeseries', 'previous'].map((name) => ({
						name,
						url: `https://app.iterable.com/${name}`,
						method: 'POST',
					})),
				}),
			),
		).toBe(4);
		const healthWindowRequests = 4 + 4 * 3;
		expect(healthWindowRequests * 4).toBe(64);
		expect(healthWindowRequests * 4 * 70).toBe(4480);
	});

	it('runs lockstep rounds, tags Iterable-Client, and extracts selected fields', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '500',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const db = openLabDatabase(':memory:');
		const manager = new ExperimentManager(env, db);

		const clients: string[] = [];
		const server = await createMockHttpServer((req, res) => {
			clients.push(String(req.headers['iterable-client'] ?? ''));
			setTimeout(() => {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify([{ 'Total Sent': { value: 42 } }]));
			}, 80);
		});

		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;

		try {
			const session = manager.createSession({ name: 'ANA-5763', clientPrefix: 'ab1c2' });
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'Health table',
				roundCount: 2,
				timeoutMs: 5000,
				selectors: [{ label: 'Total Sent', path: '$[0]["Total Sent"].value' }],
				arms: [
					{
						slug: 'control',
						role: 'control',
						endpoint: endpoint({
							id: 'c',
							name: 'Control',
							url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics',
						}),
					},
					{
						slug: 'r1-grouped',
						role: 'variant',
						endpoint: endpoint({
							id: 'v',
							name: 'Grouped',
							url: 'https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics-sc',
						}),
					},
				],
			});

			expect(created.arms.map((arm) => arm.iterableClient).sort()).toEqual([
				'rum-load-lab-ab1c2-control',
				'rum-load-lab-ab1c2-r1-grouped',
			]);

			const started = Date.now();
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: 'sess', xsrfToken: 'xsrf' },
			});

			await new Promise<void>((resolve, reject) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
				setTimeout(() => reject(new Error('experiment timed out')), 4000);
			});

			const elapsed = Date.now() - started;
			// Two 80ms rounds with arms in parallel should remain comfortably
			// below the ~320ms needed to run both arms sequentially.
			expect(elapsed).toBeLessThan(300);

			const detail = manager.getDetail(created.id);
			expect(detail.status).toBe('completed');
			expect(detail.rounds).toHaveLength(2);
			expect(detail.rounds[0]?.samples).toHaveLength(2);
			expect(
				detail.rounds[0]?.samples.every((sample) => sample.selected['Total Sent'] === 42),
			).toBe(true);
			expect(clients).toContain('rum-load-lab-ab1c2-control');
			expect(clients).toContain('rum-load-lab-ab1c2-r1-grouped');
			expect(detail.datadog.tracesUrl).toContain(
				encodeURIComponent('@iterable.client:rum-load-lab-ab1c2*'),
			);
			expect(detail.session.clientPrefix).toBe('ab1c2');
			expect(detail.arms[0]?.endpoint.credentialPairs).toBeUndefined();
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('persists scenario step metrics and named-step selector values', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '50',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const server = await createMockHttpServer((req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			if (req.url?.includes('campaigns-for-metrics')) {
				res.end('[{"campaignId":7}]');
				return;
			}
			res.end(JSON.stringify({ value: req.url }));
		});
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;

		try {
			const session = manager.createSession({ name: 'scenario', clientPrefix: 'scn1' });
			const scenarioSteps = (prefix: string) => [
				{
					name: 'table',
					url: `https://app.iterable.com/${prefix}/table`,
					method: 'POST' as const,
					body: '{"campaignIds":[]}',
				},
				{
					name: 'timeseries',
					url: `https://app.iterable.com/${prefix}/timeseries`,
					method: 'POST' as const,
					body: '{"campaignIds":[]}',
				},
			];
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'scenario comparison',
				roundCount: 1,
				timeoutMs: 5000,
				selectors: [{ step: 'timeseries', label: 'path', path: '$.value' }],
				arms: [
					{
						slug: 'control',
						role: 'control',
						endpoint: endpoint({
							id: 'c',
							name: 'Control',
							url: 'https://app.iterable.com/control/table',
							prelude: {
								url: 'https://app.iterable.com/campaigns-for-metrics',
								method: 'POST',
								body: '{}',
								select: 'campaignId',
								assignTo: 'campaignIds',
							},
							steps: scenarioSteps('control'),
						}),
					},
					{
						slug: 'combined',
						role: 'variant',
						endpoint: endpoint({
							id: 'v',
							name: 'Combined',
							url: 'https://app.iterable.com/combined/table',
							steps: scenarioSteps('combined'),
						}),
					},
				],
			});
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: 'sess', xsrfToken: 'xsrf' },
			});
			await new Promise<void>((resolve) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
			});

			const detail = manager.getDetail(created.id);
			const control = detail.rounds[0]!.samples.find(
				(sample) => sample.armId === detail.arms.find((arm) => arm.slug === 'control')!.id,
			)!;
			const variant = detail.rounds[0]!.samples.find(
				(sample) => sample.armId === detail.arms.find((arm) => arm.slug === 'combined')!.id,
			)!;
			expect(control.outboundRequestCount).toBe(3);
			expect(variant.outboundRequestCount).toBe(2);
			expect(control.steps).toHaveLength(2);
			expect(control.steps.find((step) => step.name === 'timeseries')?.selected.path).toContain(
				'/control/timeseries',
			);
			expect(control.selected.path).toContain('/control/timeseries');
			expect(detail.arms[0]?.endpoint.steps).toHaveLength(2);
			expect(detail.arms[0]?.endpoint.credentialPairs).toBeUndefined();
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('runs harvested targets sequentially while keeping arms lockstep per target', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '500',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const cookies: string[] = [];
		const server = await createMockHttpServer((req, res) => {
			cookies.push(String(req.headers.cookie ?? ''));
			setTimeout(() => {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end('{}');
			}, 60);
		});
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;

		try {
			const session = manager.createSession({ name: 'targets', clientPrefix: 'multi1' });
			const targets = [
				{
					id: '10:101',
					orgId: 10,
					orgName: 'Alpha',
					adminEmail: 'alpha@example.com',
					projectId: 101,
					projectName: 'Production',
					label: 'Alpha · Production',
				},
				{
					id: '20:202',
					orgId: 20,
					orgName: 'Beta',
					adminEmail: 'beta@example.com',
					projectId: 202,
					projectName: 'Analytics',
					label: 'Beta · Analytics',
				},
			];
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'multi-org',
				roundCount: 1,
				timeoutMs: 5000,
				selectors: [],
				targets,
				arms: [
					{
						slug: 'control',
						role: 'control',
						endpoint: endpoint({
							id: 'c',
							name: 'Control',
							url: 'https://app.iterable.com/control',
						}),
					},
					{
						slug: 'variant',
						role: 'variant',
						endpoint: endpoint({
							id: 'v',
							name: 'Variant',
							url: 'https://app.iterable.com/variant',
						}),
					},
				],
			});

			const startedAt = Date.now();
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: '', xsrfToken: '' },
				targets: targets.map((target) => ({
					...target,
					credentials: {
						iterableSession: `session-${target.orgId}`,
						xsrfToken: `xsrf-${target.orgId}`,
					},
				})),
			});
			await new Promise<void>((resolve) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
			});

			expect(Date.now() - startedAt).toBeGreaterThanOrEqual(100);
			expect(cookies.slice(0, 2).every((cookie) => cookie.includes('session-10'))).toBe(true);
			expect(cookies.slice(2, 4).every((cookie) => cookie.includes('session-20'))).toBe(true);
			const detail = manager.getDetail(created.id);
			expect(detail.targets).toEqual(targets);
			expect(detail.rounds[0]?.samples).toHaveLength(4);
			expect(new Set(detail.rounds[0]?.samples.map((sample) => sample.targetId))).toEqual(
				new Set(['10:101', '20:202']),
			);
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('runs every group once and concurrently for a suite dry run', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '20',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		let inFlight = 0;
		let maxInFlight = 0;
		const server = await createMockHttpServer((_req, res) => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			setTimeout(() => {
				inFlight -= 1;
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end('{}');
			}, 40);
		});
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;

		try {
			const session = manager.createSession({ name: 'suite', clientPrefix: 'suite1' });
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'all windows',
				roundCount: 1,
				timeoutMs: 5000,
				selectors: [],
				suite: { requestsPerHour: 10, dryRun: true, seed: 'test-seed' },
				arms: ['today', '7d'].flatMap((group) => [
					{
						group,
						slug: `control-${group}`,
						role: 'control' as const,
						endpoint: endpoint({
							id: `c-${group}`,
							name: `Control ${group}`,
							url: `https://app.iterable.com/${group}/control`,
						}),
					},
					{
						group,
						slug: `variant-${group}`,
						role: 'variant' as const,
						endpoint: endpoint({
							id: `v-${group}`,
							name: `Variant ${group}`,
							url: `https://app.iterable.com/${group}/variant`,
						}),
					},
				]),
			});
			expect(created.suite).toMatchObject({
				requestsPerHour: 10,
				dryRun: true,
				seed: 'test-seed',
				sameTargetMinGapMs: 3_600_000,
			});
			expect(new Set(created.arms.map((arm) => arm.group))).toEqual(new Set(['today', '7d']));

			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: 'sess', xsrfToken: 'xsrf' },
			});
			await new Promise<void>((resolve) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
			});

			const detail = manager.getDetail(created.id);
			expect(detail.status).toBe('completed');
			expect(detail.rounds).toHaveLength(1);
			expect(detail.rounds[0]?.samples).toHaveLength(4);
			expect(maxInFlight).toBe(4);
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('allows isolated singleton control and variant groups in a suite', () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '500',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const session = manager.createSession({ name: 'isolated suite', clientPrefix: 'solo1' });

		const created = manager.createExperiment({
			sessionId: session.id,
			name: 'one arm at a time',
			roundCount: 1,
			timeoutMs: 5000,
			selectors: [],
			suite: { requestsPerHour: 100, dryRun: true, seed: 'isolated-seed' },
			arms: [
				{
					group: 'control-today',
					slug: 'control-today',
					role: 'control',
					endpoint: endpoint({
						id: 'control-today',
						name: 'Control today',
						url: 'https://app.iterable.com/control/today',
					}),
				},
				{
					group: 'candidate-prune-today',
					slug: 'candidate-prune-today',
					role: 'variant',
					endpoint: endpoint({
						id: 'candidate-prune-today',
						name: 'Candidate prune today',
						url: 'https://app.iterable.com/candidate-prune/today',
					}),
				},
			],
		});

		expect(created.arms.map((arm) => ({ group: arm.group, role: arm.role }))).toEqual([
			{ group: 'control-today', role: 'control' },
			{ group: 'candidate-prune-today', role: 'variant' },
		]);
	});

	it('defaults same-org cooldown to one hour and still allows an explicit 0', () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '500',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const session = manager.createSession({ name: 'cooldown defaults', clientPrefix: 'cool1' });
		const arms = ['today', '7d'].map((group) => ({
			group,
			slug: `control-${group}`,
			role: 'control' as const,
			endpoint: endpoint({
				id: `c-${group}`,
				name: `Control ${group}`,
				url: `https://app.iterable.com/${group}/control`,
			}),
		}));

		const omitted = manager.createExperiment({
			sessionId: session.id,
			name: 'default cooldown',
			roundCount: 1,
			timeoutMs: 5000,
			selectors: [],
			suite: { requestsPerHour: 116, dryRun: true },
			arms,
		});
		expect(omitted.suite?.sameTargetMinGapMs).toBe(3_600_000);

		const disabled = manager.createExperiment({
			sessionId: session.id,
			name: 'disabled cooldown',
			roundCount: 1,
			timeoutMs: 5000,
			selectors: [],
			suite: { requestsPerHour: 116, dryRun: true, sameTargetMinGapMs: 0 },
			arms: arms.map((arm) => ({
				...arm,
				slug: `${arm.slug}-off`,
				endpoint: endpoint({ ...arm.endpoint, id: `${arm.endpoint.id}-off` }),
			})),
		});
		expect(disabled.suite?.sameTargetMinGapMs).toBe(0);
	});

	it('pauses on rejected credentials and resumes the unfinished suite', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '20',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		let rejectCredentials = true;
		const server = await createMockHttpServer((_req, res) => {
			res.writeHead(rejectCredentials ? 403 : 200, { 'Content-Type': 'application/json' });
			res.end('{}');
		});
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;
		try {
			const session = manager.createSession({ name: 'auth suite', clientPrefix: 'auth1' });
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'auth rejection',
				roundCount: 1,
				timeoutMs: 5000,
				selectors: [],
				suite: { requestsPerHour: 10, dryRun: true },
				arms: ['today', '7d'].map((group) => ({
					group,
					slug: `control-${group}`,
					role: 'control',
					endpoint: endpoint({
						id: `c-${group}`,
						name: `Control ${group}`,
						url: `https://app.iterable.com/${group}`,
					}),
				})),
			});
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: 'rejected', xsrfToken: 'rejected' },
			});
			await new Promise<void>((resolve) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
			});
			const paused = manager.getDetail(created.id);
			expect(paused.status).toBe('paused');
			expect(paused.finishedAt).toBeNull();
			expect(paused.rounds).toHaveLength(1);
			expect(paused.rounds[0]?.finishedAt).toBeNull();

			rejectCredentials = false;
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: 'fresh', xsrfToken: 'fresh' },
			});
			await new Promise<void>((resolve) => {
				manager.subscribe(created.id, (event) => {
					if (event.type === 'done') resolve();
				});
			});
			const completed = manager.getDetail(created.id);
			expect(completed.status).toBe('completed');
			expect(completed.rounds).toHaveLength(1);
			expect(completed.rounds[0]?.finishedAt).not.toBeNull();
			expect(completed.rounds[0]?.samples).toHaveLength(4);
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('does not repeat completed harvested visits after an auth pause', async () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '1000000000',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		let requestCount = 0;
		let rejectSecondRequest = true;
		const server = await createMockHttpServer((_req, res) => {
			requestCount += 1;
			res.writeHead(rejectSecondRequest && requestCount === 2 ? 403 : 200, {
				'Content-Type': 'application/json',
			});
			res.end('{}');
		});
		const originalFetch = globalThis.fetch;
		globalThis.fetch = createLocalFetch(server.baseUrl) as typeof fetch;
		try {
			const session = manager.createSession({ name: 'resumable harvest', clientPrefix: 'resume1' });
			const targets = [
				{
					id: '10:101',
					orgId: 10,
					orgName: 'Alpha',
					adminEmail: 'alpha@example.com',
					projectId: 101,
					projectName: 'One',
					label: 'Alpha · One',
				},
				{
					id: '20:202',
					orgId: 20,
					orgName: 'Beta',
					adminEmail: 'beta@example.com',
					projectId: 202,
					projectName: 'Two',
					label: 'Beta · Two',
				},
			];
			const created = manager.createExperiment({
				sessionId: session.id,
				name: 'resume remaining visits',
				roundCount: 1,
				timeoutMs: 5000,
				selectors: [],
				targets,
				suite: {
					requestsPerHour: 1_000_000_000,
					dryRun: false,
					sameTargetMinGapMs: 0,
					seed: 'resume-seed',
				},
				arms: ['today', '7d'].map((group) => ({
					group,
					slug: `control-${group}`,
					role: 'control',
					endpoint: endpoint({
						id: `c-${group}`,
						name: `Control ${group}`,
						url: `https://app.iterable.com/${group}`,
					}),
				})),
			});
			const runtimeTargets = targets.map((target) => ({
				...target,
				credentials: { iterableSession: `session-${target.orgId}`, xsrfToken: 'xsrf' },
			}));

			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: '', xsrfToken: '' },
				targets: runtimeTargets,
			});
			await new Promise<void>((resolve) =>
				manager.subscribe(created.id, (event) => event.type === 'done' && resolve()),
			);
			expect(manager.getDetail(created.id).status).toBe('paused');
			expect(requestCount).toBe(2);

			rejectSecondRequest = false;
			await manager.startExperiment({
				experimentId: created.id,
				credentials: { iterableSession: '', xsrfToken: '' },
				targets: runtimeTargets.map((target) => ({
					...target,
					credentials: { iterableSession: `fresh-${target.orgId}`, xsrfToken: 'fresh' },
				})),
			});
			await new Promise<void>((resolve) =>
				manager.subscribe(created.id, (event) => event.type === 'done' && resolve()),
			);
			const completed = manager.getDetail(created.id);
			expect(completed.status).toBe('completed');
			expect(requestCount).toBe(5);
			expect(completed.rounds[0]?.samples).toHaveLength(5);
		} finally {
			globalThis.fetch = originalFetch;
			await server.close();
		}
	});

	it('rejects experiments that exceed the hourly cap', () => {
		const env = parseEnv({
			NODE_ENV: 'test',
			MAX_REQUESTS_PER_HOUR: '3',
			ALLOWED_HOSTNAMES: 'app.iterable.com',
			SQLITE_PATH: ':memory:',
		});
		const manager = new ExperimentManager(env, openLabDatabase(':memory:'));
		const session = manager.createSession({ name: 'cap' });
		expect(() =>
			manager.createExperiment({
				sessionId: session.id,
				name: 'too many',
				roundCount: 1,
				timeoutMs: 1000,
				selectors: [],
				arms: [
					{
						slug: 'control',
						role: 'control',
						endpoint: endpoint({
							id: 'c',
							name: 'C',
							url: 'https://app.iterable.com/a',
							chain: {
								url: 'https://app.iterable.com/prelude',
								method: 'POST',
								select: 'campaignId',
								assignTo: 'campaignIds',
							},
						}),
					},
					{
						slug: 'variant',
						role: 'variant',
						endpoint: endpoint({
							id: 'v',
							name: 'V',
							url: 'https://app.iterable.com/b',
							steps: [
								{ name: 'current', url: 'https://app.iterable.com/b', method: 'POST' },
								{ name: 'previous', url: 'https://app.iterable.com/c', method: 'POST' },
							],
						}),
					},
				],
			}),
		).toThrow(ExperimentValidationError);
	});
});
