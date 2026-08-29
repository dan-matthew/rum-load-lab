import type { SessionCredentials } from '../types.js';
import type {
	BossAdminUser,
	BossUserContext,
	HarvestedTarget,
	HarvestTargetInput,
	HarvestTargetsInput,
} from './types.js';

export const BOSS_BASE_URL = 'https://boss.prd-itbl.co';

export class HarvestValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'HarvestValidationError';
	}
}

class CookieJar {
	private readonly values = new Map<string, string>();

	constructor(credentials?: SessionCredentials) {
		if (credentials) {
			this.values.set('ITERABLE_SESSION', credentials.iterableSession.trim());
			this.values.set('XSRF-TOKEN', credentials.xsrfToken.trim());
		}
	}

	clone(): CookieJar {
		const jar = new CookieJar();
		for (const [name, value] of this.values) jar.values.set(name, value);
		return jar;
	}

	header(): string {
		return [...this.values].map(([name, value]) => `${name}=${value}`).join('; ');
	}

	get(name: string): string | undefined {
		return this.values.get(name);
	}

	apply(response: Response): void {
		const headers = response.headers as Headers & { getSetCookie?: () => string[] };
		const setCookies = headers.getSetCookie?.() ?? splitCombinedSetCookie(response.headers.get('set-cookie'));
		for (const raw of setCookies) {
			const pair = raw.split(';', 1)[0];
			if (!pair) continue;
			const separator = pair.indexOf('=');
			if (separator < 1) continue;
			const name = pair.slice(0, separator).trim();
			const value = pair.slice(separator + 1).trim();
			if (value) this.values.set(name, value);
			else this.values.delete(name);
		}
	}

	credentials(): SessionCredentials {
		const iterableSession = this.get('ITERABLE_SESSION');
		const xsrfToken = this.get('XSRF-TOKEN');
		if (!iterableSession || !xsrfToken) {
			throw new HarvestValidationError('Boss response did not contain a complete session and XSRF pair');
		}
		return { iterableSession, xsrfToken };
	}
}

export class HarvestManager {
	constructor(
		private readonly fetchImpl: typeof fetch = fetch,
		private readonly baseUrl = BOSS_BASE_URL,
	) {}

	async harvest(input: HarvestTargetsInput): Promise<HarvestedTarget[]> {
		this.validateInput(input);
		const baseJar = new CookieJar(input.credentials);
		const admins = await this.getJson<BossAdminUser[]>('/i/admin/users', baseJar.clone());
		const adminByOrg = new Map(admins.map((admin) => [admin.orgId, admin]));
		const harvested: HarvestedTarget[] = [];

		for (const requested of input.targets) {
			const admin = adminByOrg.get(requested.orgId);
			if (!admin) {
				throw new HarvestValidationError(
					`Org ${requested.orgId} is not available to this Boss session`,
				);
			}
			harvested.push(await this.harvestOne(requested, admin, baseJar));
		}
		return harvested;
	}

	private async harvestOne(
		requested: HarvestTargetInput,
		admin: BossAdminUser,
		baseJar: CookieJar,
	): Promise<HarvestedTarget> {
		// Every target forks the immutable Boss credentials. Never carry org A's
		// impersonation/project session into org B.
		const jar = baseJar.clone();
		const scope = `org ${requested.orgId} (${admin.email})`;
		await this.request(
			`/settings/viewAsUser?email=${encodeURIComponent(admin.email)}`,
			jar,
			scope,
		);

		const context = await this.getJson<BossUserContext>('/i/user/context', jar, scope);
		if (context.orgId !== requested.orgId) {
			throw new HarvestValidationError(
				`Org switch verification failed: requested ${requested.orgId}, received ${context.orgId ?? 'none'}`,
			);
		}

		const project = resolveProject(requested, context.projects);
		await this.request(`/settings/changeProject?projectId=${project.id}`, jar, scope);

		const verified = await this.getJson<BossUserContext>('/i/user/context', jar, scope);
		if (verified.orgId !== requested.orgId || verified.project.id !== project.id) {
			throw new HarvestValidationError(
				`Project switch verification failed for org ${requested.orgId}, project ${project.id}`,
			);
		}

		const orgName = verified.companyName?.trim() || admin.orgName;
		return {
			id: `${requested.orgId}:${project.id}`,
			orgId: requested.orgId,
			orgName,
			adminEmail: admin.email,
			projectId: project.id,
			projectName: verified.project.name,
			label: `${orgName} · ${verified.project.name}`,
			credentials: jar.credentials(),
		};
	}

	private async getJson<T>(path: string, jar: CookieJar, scope?: string): Promise<T> {
		const response = await this.request(path, jar, scope);
		const text = await response.text();
		try {
			return JSON.parse(text) as T;
		} catch {
			throw new HarvestValidationError(`Boss returned invalid JSON for ${path}`);
		}
	}

	private async request(path: string, jar: CookieJar, scope?: string): Promise<Response> {
		const response = await this.fetchImpl(new URL(path, this.baseUrl), {
			method: 'GET',
			redirect: 'manual',
			headers: {
				Accept: 'application/json',
				Cookie: jar.header(),
				'X-XSRF-TOKEN': jar.get('XSRF-TOKEN') ?? '',
			},
		});
		jar.apply(response);
		const switching = path.startsWith('/settings/viewAsUser') || path.startsWith('/settings/changeProject');
		if (switching ? response.status >= 400 : !response.ok) {
			throw new HarvestValidationError(buildRequestError(path, response.status, scope));
		}
		return response;
	}

	private validateInput(input: HarvestTargetsInput): void {
		if (!input.credentials.iterableSession.trim() || !input.credentials.xsrfToken.trim()) {
			throw new HarvestValidationError('A configured Boss session and XSRF token are required');
		}
		if (!Array.isArray(input.targets) || input.targets.length === 0) {
			throw new HarvestValidationError('At least one org/project target is required');
		}
		if (input.targets.length > 100) {
			throw new HarvestValidationError('Harvest is limited to 100 targets at a time');
		}
		const requestedKeys = new Set<string>();
		for (const [index, target] of input.targets.entries()) {
			if (!Number.isSafeInteger(target.orgId) || target.orgId <= 0) {
				throw new HarvestValidationError(`Target ${index + 1} needs a positive orgId`);
			}
			if (!target.projectId && !target.projectName?.trim()) {
				throw new HarvestValidationError(
					`Target ${index + 1} needs projectId or projectName`,
				);
			}
			const key = `${target.orgId}:${target.projectId ?? target.projectName?.trim().toLowerCase()}`;
			if (requestedKeys.has(key)) {
				throw new HarvestValidationError(`Target ${index + 1} is duplicated`);
			}
			requestedKeys.add(key);
		}
	}
}

function buildRequestError(path: string, status: number, scope?: string): string {
	const where = scope ? ` for ${scope}` : '';
	const base = `Boss request ${path.split('?')[0]} failed with HTTP ${status}${where}`;
	if (status !== 401 && status !== 403) return base;
	// Boss lists an org in /i/admin/users as soon as its attributes are set, but
	// refuses impersonation until the access grant itself is approved — and a
	// session minted before approval stays stale even afterwards.
	return `${base}. Boss refused this session: confirm the access request covering this org is approved, then copy a fresh ITERABLE_SESSION and XSRF-TOKEN from a new Boss login.`;
}

function resolveProject(
	requested: HarvestTargetInput,
	projects: BossUserContext['projects'],
): BossUserContext['projects'][number] {
	if (requested.projectId !== undefined) {
		const project = projects.find((candidate) => candidate.id === requested.projectId);
		if (!project) {
			throw new HarvestValidationError(
				`Project ${requested.projectId} is not available in org ${requested.orgId}`,
			);
		}
		return project;
	}

	const name = requested.projectName!.trim().toLowerCase();
	const matches = projects.filter((candidate) => candidate.name.trim().toLowerCase() === name);
	if (matches.length !== 1) {
		throw new HarvestValidationError(
			matches.length === 0
				? `Project "${requested.projectName}" is not available in org ${requested.orgId}`
				: `Project name "${requested.projectName}" is ambiguous in org ${requested.orgId}; use projectId`,
		);
	}
	return matches[0]!;
}

function splitCombinedSetCookie(value: string | null): string[] {
	if (!value) return [];
	// A fallback for fetch implementations without Headers.getSetCookie().
	// Commas inside an Expires attribute must not split the cookie.
	return value.split(/,(?=\s*[^;,=\s]+=[^;,]+)/g);
}
