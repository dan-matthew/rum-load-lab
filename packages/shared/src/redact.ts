export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_PATTERN =
	/(cookie|token|session|authorization|auth|secret|password|api[-_]?key|xsrf|credential)/i;

const SENSITIVE_VALUE_PATTERNS = [
	/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
	/\bITERABLE_SESSION=[^;\s]+/i,
	/\bX-XSRF-TOKEN:\s*\S+/i,
];

function isSensitiveKey(key: string): boolean {
	return SENSITIVE_KEY_PATTERN.test(key);
}

function redactStringValue(value: string): string {
	for (const pattern of SENSITIVE_VALUE_PATTERNS) {
		if (pattern.test(value)) {
			return REDACTED;
		}
	}

	return value;
}

function redactUnknown(value: unknown, parentKey?: string): unknown {
	if (value === null || value === undefined) {
		return value;
	}

	if (typeof value === 'string') {
		if (parentKey && isSensitiveKey(parentKey)) {
			return REDACTED;
		}

		return redactStringValue(value);
	}

	if (typeof value === 'number' || typeof value === 'boolean') {
		if (parentKey && isSensitiveKey(parentKey)) {
			return REDACTED;
		}

		return value;
	}

	if (Array.isArray(value)) {
		return value.map((item) => redactUnknown(item, parentKey));
	}

	if (typeof value === 'object') {
		const result: Record<string, unknown> = {};
		for (const [key, nested] of Object.entries(value)) {
			if (isSensitiveKey(key)) {
				result[key] = REDACTED;
			} else {
				result[key] = redactUnknown(nested, key);
			}
		}
		return result;
	}

	return value;
}

/**
 * Redacts sensitive keys and known credential patterns from strings or structured data.
 */
export function redactSecrets(value: string): string;
export function redactSecrets<T extends Record<string, unknown>>(value: T): T;
export function redactSecrets<T>(value: T[]): T[];
export function redactSecrets(value: unknown): unknown {
	if (typeof value === 'string') {
		let redacted = value;
		for (const pattern of SENSITIVE_VALUE_PATTERNS) {
			redacted = redacted.replace(pattern, REDACTED);
		}
		return redacted;
	}

	return redactUnknown(value);
}
