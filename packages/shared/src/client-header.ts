export const ITERABLE_CLIENT_HEADER = 'Iterable-Client';
export const DEFAULT_ITERABLE_CLIENT_VALUE = 'rum-load-lab';

export function normalizeIterableClient(value: string): string {
	return value.trim();
}

export function isIterableClientHeader(name: string): boolean {
	return name.trim().toLowerCase() === ITERABLE_CLIENT_HEADER.toLowerCase();
}

export function validateIterableClientValue(value: string): string | null {
	const normalized = normalizeIterableClient(value);
	if (!normalized) return 'Iterable-Client value is required';
	if (normalized.length > 128) return 'Iterable-Client value must be 128 characters or fewer';
	return null;
}
