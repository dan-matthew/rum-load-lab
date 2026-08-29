export interface ResponseSelector {
	label: string;
	path: string;
}

export const DEFAULT_RESPONSE_SELECTORS: ResponseSelector[] = [
	{ label: 'Total Sent', path: '$[0]["Total Sent"].value' },
];
