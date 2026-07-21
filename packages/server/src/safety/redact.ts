import { redactSecrets as sharedRedactSecrets, REDACTED } from '@rum-load-lab/shared';

export { REDACTED };
export const redactSecrets = sharedRedactSecrets;

export function redactUnknown(error: unknown): string {
	if (error instanceof Error) {
		return sharedRedactSecrets(error.message);
	}
	if (typeof error === 'string') {
		return sharedRedactSecrets(error);
	}
	return sharedRedactSecrets(String(error));
}
