export const ITERABLE_CLIENT_HEADER = 'Iterable-Client';
export const DEFAULT_ITERABLE_CLIENT_VALUE = 'rum-load-lab';

/** Play only copies Iterable-Client onto `iterable.client` when it matches this slug. */
export const ITERABLE_CLIENT_SLUG = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
export const ITERABLE_CLIENT_MAX_LENGTH = 64;

export function normalizeIterableClient(value: string): string {
	return value.trim();
}

export function isIterableClientHeader(name: string): boolean {
	return name.trim().toLowerCase() === ITERABLE_CLIENT_HEADER.toLowerCase();
}

export function validateIterableClientValue(value: string): string | null {
	const normalized = normalizeIterableClient(value);
	if (!normalized) return 'Iterable-Client value is required';
	if (normalized.length > ITERABLE_CLIENT_MAX_LENGTH) {
		return `Iterable-Client value must be ${ITERABLE_CLIENT_MAX_LENGTH} characters or fewer`;
	}
	if (!ITERABLE_CLIENT_SLUG.test(normalized)) {
		return 'Iterable-Client must start with a letter and contain only letters, digits, ".", "_" or "-"';
	}
	return null;
}

/** Leaves room for `rum-load-lab-{8-char-prefix}-`. */
const ARM_SLUG = /^[A-Za-z][A-Za-z0-9._-]{0,41}$/;

export function slugFromName(name: string): string {
	const cleaned = name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '');
	const lettered = cleaned.replace(/^[^a-z]+/, '') || 'arm';
	return lettered.slice(0, 42);
}

export function validateArmSlug(slug: string): string | null {
	const normalized = slug.trim();
	if (!normalized) return 'Arm slug is required';
	if (!ARM_SLUG.test(normalized)) {
		return 'Arm slug must start with a letter and contain only letters, digits, ".", "_" or "-"';
	}
	return null;
}

export function validateSessionPrefix(prefix: string): string | null {
	const normalized = prefix.trim();
	if (!/^[A-Za-z][A-Za-z0-9]{3,7}$/.test(normalized)) {
		return 'Session client prefix must be 4–8 alphanumeric characters starting with a letter';
	}
	return null;
}

export function newSessionClientPrefix(): string {
	const letters = 'abcdefghijklmnopqrstuvwxyz';
	const rest = 'abcdefghijklmnopqrstuvwxyz0123456789';
	let prefix = letters[Math.floor(Math.random() * letters.length)]!;
	for (let index = 0; index < 4; index += 1) {
		prefix += rest[Math.floor(Math.random() * rest.length)]!;
	}
	return prefix;
}

/** `rum-load-lab-{sessionPrefix}-{armSlug}` — kept within the 64-char slug cap. */
export function buildArmIterableClient(sessionPrefix: string, armSlug: string): string {
	const prefixIssue = validateSessionPrefix(sessionPrefix);
	if (prefixIssue) throw new Error(prefixIssue);
	const slugIssue = validateArmSlug(armSlug);
	if (slugIssue) throw new Error(slugIssue);
	const value = `${DEFAULT_ITERABLE_CLIENT_VALUE}-${sessionPrefix.trim()}-${armSlug.trim()}`;
	const issue = validateIterableClientValue(value);
	if (issue) throw new Error(issue);
	return value;
}

/**
 * Adds a scenario hop name to an arm's client tag so Datadog can distinguish
 * the prelude and concurrent steps: `{armClient}-{hopSlug}`.
 */
export function buildScenarioHopIterableClient(
	armIterableClient: string,
	hopName: string,
): string {
	const base = normalizeIterableClient(armIterableClient);
	const baseIssue = validateIterableClientValue(base);
	if (baseIssue) throw new Error(baseIssue);
	const hopSlug = slugFromName(hopName);
	const value = `${base}-${hopSlug}`;
	const issue = validateIterableClientValue(value);
	if (issue) {
		throw new Error(`Scenario hop "${hopName}" cannot be added to Iterable-Client: ${issue}`);
	}
	return value;
}
