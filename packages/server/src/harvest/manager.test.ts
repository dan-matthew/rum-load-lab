import { describe, expect, it, vi } from 'vitest';
import { HarvestManager } from './manager.js';

describe('HarvestManager', () => {
	it('forks the base cookie jar and verifies every org/project switch', async () => {
		let activeOrg: number | null = null;
		let activeProject: number | null = null;
		const viewCookies: string[] = [];
		const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(String(input));
			const cookie = new Headers(init?.headers).get('cookie') ?? '';

			if (url.pathname === '/i/admin/users') {
				return json([
					{ orgId: 10, orgName: 'Alpha', email: 'alpha@example.com' },
					{ orgId: 20, orgName: 'Beta', email: 'beta@example.com' },
				]);
			}
			if (url.pathname === '/settings/viewAsUser') {
				viewCookies.push(cookie);
				activeOrg = url.searchParams.get('email') === 'alpha@example.com' ? 10 : 20;
				activeProject = null;
				return json({}, `ITERABLE_SESSION=org-${activeOrg}; Path=/; HttpOnly`);
			}
			if (url.pathname === '/settings/changeProject') {
				activeProject = Number(url.searchParams.get('projectId'));
				return json({}, `ITERABLE_SESSION=project-${activeProject}; Path=/; HttpOnly`);
			}
			if (url.pathname === '/i/user/context') {
				const projects =
					activeOrg === 10
						? [{ id: 101, name: 'Production' }]
						: [{ id: 202, name: 'Analytics' }];
				return json({
					orgId: activeOrg,
					companyName: activeOrg === 10 ? 'Alpha' : 'Beta',
					project: {
						id: activeProject ?? projects[0]!.id,
						name: projects.find((item) => item.id === (activeProject ?? projects[0]!.id))!.name,
					},
					projects,
				});
			}
			return new Response('not found', { status: 404 });
		});
		const manager = new HarvestManager(fetchMock as typeof fetch, 'https://boss.prd-itbl.co');

		const targets = await manager.harvest({
			credentials: { iterableSession: 'base-session', xsrfToken: 'base-xsrf' },
			targets: [
				{ orgId: 10, projectId: 101 },
				{ orgId: 20, projectName: 'analytics' },
			],
		});

		expect(viewCookies).toEqual([
			'ITERABLE_SESSION=base-session; XSRF-TOKEN=base-xsrf',
			'ITERABLE_SESSION=base-session; XSRF-TOKEN=base-xsrf',
		]);
		expect(targets).toMatchObject([
			{
				orgId: 10,
				projectId: 101,
				label: 'Alpha · Production',
				credentials: { iterableSession: 'project-101', xsrfToken: 'base-xsrf' },
			},
			{
				orgId: 20,
				projectId: 202,
				label: 'Beta · Analytics',
				credentials: { iterableSession: 'project-202', xsrfToken: 'base-xsrf' },
			},
		]);
	});

	it('names the org and explains a refused impersonation', async () => {
		const fetchMock = vi.fn(async (input: string | URL | Request) => {
			const url = new URL(String(input));
			if (url.pathname === '/i/admin/users') {
				return json([{ orgId: 3273, orgName: 'TaxSlayer', email: 'admin@example.com' }]);
			}
			if (url.pathname === '/settings/viewAsUser') return json({});
			return new Response('forbidden', { status: 403 });
		});
		const manager = new HarvestManager(fetchMock as typeof fetch, 'https://boss.prd-itbl.co');

		await expect(
			manager.harvest({
				credentials: { iterableSession: 'stale', xsrfToken: 'stale' },
				targets: [{ orgId: 3273, projectId: 22535 }],
			}),
		).rejects.toThrow(/\/i\/user\/context failed with HTTP 403 for org 3273 \(admin@example\.com\)/);
	});
});

function json(body: unknown, setCookie?: string): Response {
	const headers = new Headers({ 'Content-Type': 'application/json' });
	if (setCookie) headers.append('Set-Cookie', setCookie);
	return new Response(JSON.stringify(body), { status: 200, headers });
}
