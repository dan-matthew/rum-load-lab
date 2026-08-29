/**
 * Chained request helpers: collect a field from a prelude JSON response and
 * write it into the next request body. The pair is one logical unit.
 */

export function getAtPath(value: unknown, path: string): unknown {
	if (!path.trim()) return undefined;
	return walk(value, path.split('.').filter(Boolean));
}

function walk(value: unknown, parts: string[]): unknown {
	if (parts.length === 0) return value;
	if (value === null || value === undefined) return undefined;
	if (Array.isArray(value)) {
		return value.flatMap((item) => {
			const got = walk(item, parts);
			if (got === undefined) return [];
			return Array.isArray(got) ? got : [got];
		});
	}
	if (typeof value !== 'object') return undefined;
	const [head, ...rest] = parts;
	return walk((value as Record<string, unknown>)[head!], rest);
}

/**
 * Pull values for `field` (dotted path) from a JSON payload.
 * Arrays of objects become a list of that field (e.g. `campaignId` → ids).
 */
export function extractJsonField(payload: unknown, field: string): unknown[] {
	const trimmed = field.trim();
	if (!trimmed) return [];

	if (Array.isArray(payload)) {
		return payload.flatMap((item) => {
			const value = getAtPath(item, trimmed);
			if (value === undefined) return [];
			return Array.isArray(value) ? value : [value];
		});
	}

	const direct = getAtPath(payload, trimmed);
	if (Array.isArray(direct)) return direct;
	if (direct !== undefined) return [direct];
	return [];
}

/**
 * Resolve a compact display value. Dotted paths use {@link extractJsonField};
 * `$…` uses a small JSONPath subset: `$[0]["Total Sent"].value`.
 */
export function extractSelectedValue(payload: unknown, path: string): unknown {
	const trimmed = path.trim();
	if (!trimmed) return undefined;
	if (trimmed.startsWith('$')) return resolveJsonPath(payload, trimmed);
	const values = extractJsonField(payload, trimmed);
	if (values.length === 0) return undefined;
	if (values.length === 1) return values[0];
	return values;
}

export function resolveJsonPath(payload: unknown, path: string): unknown {
	if (!path.startsWith('$')) return undefined;
	let current: unknown = payload;
	let index = 1;
	while (index < path.length) {
		if (current === null || current === undefined) return undefined;
		const char = path[index];
		if (char === '.') {
			index += 1;
			let key = '';
			while (index < path.length && /[A-Za-z0-9_]/.test(path[index]!)) {
				key += path[index];
				index += 1;
			}
			if (!key || typeof current !== 'object' || Array.isArray(current)) return undefined;
			current = (current as Record<string, unknown>)[key];
			continue;
		}
		if (char === '[') {
			index += 1;
			if (path[index] === '"' || path[index] === "'") {
				const quote = path[index]!;
				index += 1;
				let key = '';
				while (index < path.length && path[index] !== quote) {
					key += path[index];
					index += 1;
				}
				if (path[index] !== quote) return undefined;
				index += 1;
				if (path[index] !== ']') return undefined;
				index += 1;
				if (typeof current !== 'object' || current === null) return undefined;
				current = Array.isArray(current)
					? undefined
					: (current as Record<string, unknown>)[key];
				continue;
			}
			let digits = '';
			while (index < path.length && /\d/.test(path[index]!)) {
				digits += path[index];
				index += 1;
			}
			if (path[index] !== ']' || !digits) return undefined;
			index += 1;
			if (!Array.isArray(current)) return undefined;
			current = current[Number(digits)];
			continue;
		}
		return undefined;
	}
	return current;
}

export function assignJsonField(body: string | undefined, field: string, value: unknown): string {
	const trimmed = field.trim();
	if (!trimmed) {
		throw new Error('assignTo field is required');
	}

	let parsed: unknown = {};
	if (body?.trim()) {
		parsed = JSON.parse(body);
	}
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error('Primary request body must be a JSON object to receive chained values');
	}

	const next = { ...(parsed as Record<string, unknown>) };
	setAtPath(next, trimmed, value);
	return JSON.stringify(next);
}

function setAtPath(target: Record<string, unknown>, path: string, value: unknown): void {
	const parts = path.split('.').filter(Boolean);
	let current: Record<string, unknown> = target;
	for (let index = 0; index < parts.length - 1; index += 1) {
		const part = parts[index]!;
		const existing = current[part];
		if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
			current[part] = {};
		}
		current = current[part] as Record<string, unknown>;
	}
	current[parts[parts.length - 1]!] = value;
}
