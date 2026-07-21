const PROTECTED_HEADERS = new Set([
	'host',
	'content-length',
	'cookie',
	'x-xsrf-token',
	'iterable-client',
]);

export function isProtectedHeader(name: string): boolean {
	return PROTECTED_HEADERS.has(name.trim().toLowerCase());
}

export function findProtectedHeaders(headers: Array<{ name: string; value: string }>): string[] {
	return headers
		.map((header) => header.name.trim())
		.filter((name) => name.length > 0 && isProtectedHeader(name));
}
