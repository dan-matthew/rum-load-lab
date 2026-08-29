import { z } from 'zod';
import { DEFAULT_ITERABLE_CLIENT_VALUE } from './client-header.js';

export const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export type HttpMethod = z.infer<typeof HttpMethodSchema>;

const BODY_SUPPORTED_METHODS = new Set<HttpMethod>(['POST', 'PUT', 'PATCH']);

export const CustomHeaderSchema = z.object({
	name: z.string().min(1, 'Header name is required'),
	value: z.string(),
});

export type CustomHeader = z.infer<typeof CustomHeaderSchema>;

export const ChainConfigSchema = z.object({
	url: z
		.string()
		.url('Chain URL must be a valid URL')
		.refine((value) => value.startsWith('https://'), {
			message: 'Chain URL must use HTTPS',
		}),
	method: HttpMethodSchema.default('POST'),
	body: z.string().optional(),
	/** Field (dotted path) to collect from the prelude JSON response. */
	select: z.string().min(1, 'Chain select field is required'),
	/** Body field on this endpoint that receives the collected values. */
	assignTo: z.string().min(1, 'Chain assignTo field is required'),
});

export type ChainConfig = z.infer<typeof ChainConfigSchema>;

export const ScenarioStepSchema = z.object({
	name: z.string().trim().min(1, 'Scenario step name is required'),
	url: z
		.string()
		.url('Scenario step URL must be a valid URL')
		.refine((value) => value.startsWith('https://'), {
			message: 'Scenario step URL must use HTTPS',
		}),
	method: HttpMethodSchema.default('POST'),
	body: z.string().optional(),
	required: z.boolean().optional().default(true),
});

export type ScenarioStep = z.infer<typeof ScenarioStepSchema>;

export const CredentialPairSchema = z.object({
	id: z.string().min(1, 'Credential pair id is required'),
	label: z.string().optional(),
	iterableSession: z.string().min(1, 'Iterable session is required'),
	xsrfToken: z.string().min(1, 'XSRF token is required'),
});

export type CredentialPair = z.infer<typeof CredentialPairSchema>;

export const EndpointConfigSchema = z
	.object({
		id: z.string().min(1, 'Endpoint id is required'),
		name: z.string().min(1, 'Endpoint name is required'),
		url: z
			.string()
			.url('URL must be a valid URL')
			.refine((value) => value.startsWith('https://'), {
				message: 'URL must use HTTPS',
			})
			.optional(),
		method: HttpMethodSchema.default('POST'),
		body: z.string().optional(),
		xsrfTokenOverride: z.string().optional(),
		credentialPairs: z.array(CredentialPairSchema).optional(),
		customHeaders: z.array(CustomHeaderSchema).optional(),
		/**
		 * Optional prelude request. Its response feeds this endpoint; the pair
		 * is scheduled and timed as one unit.
		 */
		chain: ChainConfigSchema.optional(),
		/** Scenario-only prelude shared by every concurrent step. */
		prelude: ChainConfigSchema.optional(),
		/** Named requests executed concurrently after the optional prelude. */
		steps: z.array(ScenarioStepSchema).min(1, 'At least one scenario step is required').optional(),
		/** Client-side experiment-suite grouping; never sent as an HTTP header. */
		suiteGroup: z.string().trim().min(1).max(80).optional(),
		weight: z.number().positive('Weight must be a positive number'),
		enabled: z.boolean(),
	})
	.superRefine((endpoint, ctx) => {
		const scenario = endpoint.steps && endpoint.steps.length > 0;
		if (!scenario && !endpoint.url) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['url'],
				message: 'URL is required for a single endpoint',
			});
		}
		if (scenario && endpoint.chain) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['chain'],
				message: 'Scenario endpoints use prelude instead of chain',
			});
		}
		if (!scenario && endpoint.prelude) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['prelude'],
				message: 'Prelude is only valid with scenario steps',
			});
		}

		const body = endpoint.body?.trim() ?? '';

		if (endpoint.method === 'GET' && body.length > 0) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ['body'],
				message: 'GET requests must not include a body',
			});
		}

		if (BODY_SUPPORTED_METHODS.has(endpoint.method) && body.length > 0) {
			try {
				JSON.parse(body);
			} catch {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ['body'],
					message: 'Body must be valid JSON',
				});
			}
		}

		const stepNames = new Set<string>();
		for (const [index, step] of (endpoint.steps ?? []).entries()) {
			const normalizedName = step.name.trim().toLowerCase();
			if (stepNames.has(normalizedName)) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ['steps', index, 'name'],
					message: 'Scenario step names must be unique',
				});
			}
			stepNames.add(normalizedName);
			const stepBody = step.body?.trim() ?? '';
			if (step.method === 'GET' && stepBody) {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ['steps', index, 'body'],
					message: 'GET scenario steps must not include a body',
				});
			} else if (BODY_SUPPORTED_METHODS.has(step.method) && stepBody) {
				try {
					JSON.parse(stepBody);
				} catch {
					ctx.addIssue({
						code: z.ZodIssueCode.custom,
						path: ['steps', index, 'body'],
						message: 'Scenario step body must be valid JSON',
					});
				}
			}
		}

		const chain = endpoint.chain ?? endpoint.prelude;
		if (!chain) return;

		const chainBody = chain.body?.trim() ?? '';
		if (chain.method === 'GET' && chainBody.length > 0) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: [endpoint.prelude ? 'prelude' : 'chain', 'body'],
				message: 'GET prelude requests must not include a body',
			});
		}
		if (BODY_SUPPORTED_METHODS.has(chain.method) && chainBody.length > 0) {
			try {
				JSON.parse(chainBody);
			} catch {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: [endpoint.prelude ? 'prelude' : 'chain', 'body'],
					message: 'Prelude body must be valid JSON',
				});
			}
		}
	});

export type EndpointConfig = z.infer<typeof EndpointConfigSchema>;

export const GlobalCredentialsSchema = z.object({
	iterableSession: z.string().min(1, 'Iterable session is required'),
	defaultXsrfToken: z.string().min(1, 'Default XSRF token is required'),
});

export type GlobalCredentials = z.infer<typeof GlobalCredentialsSchema>;

export const TrafficConfigSchema = z.object({
	durationMs: z.number().int().positive('Duration must be positive'),
	targetRequestsPerHour: z.number().positive('Target requests per hour must be positive'),
	maxInFlight: z.number().int().positive('Max in-flight must be a positive integer'),
	requestTimeoutMs: z.number().int().positive('Request timeout must be positive'),
	jitterEnabled: z.boolean(),
});

export type TrafficConfig = z.infer<typeof TrafficConfigSchema>;

export const RunConfigSchema = z.object({
	endpoints: z.array(EndpointConfigSchema).min(1, 'At least one endpoint is required'),
	traffic: TrafficConfigSchema,
	iterableClient: z
		.string()
		.trim()
		.min(1, 'Iterable-Client value is required')
		.max(64, 'Iterable-Client value must be 64 characters or fewer')
		.default(DEFAULT_ITERABLE_CLIENT_VALUE),
});

export type RunConfig = z.infer<typeof RunConfigSchema>;

export const RunConfigurationSchema = RunConfigSchema.extend({
	credentials: GlobalCredentialsSchema,
});

export type RunConfiguration = z.infer<typeof RunConfigurationSchema>;

export const RunStartRequestSchema = z.object({
	config: RunConfigSchema,
	credentials: GlobalCredentialsSchema,
});

export type RunStartRequest = z.infer<typeof RunStartRequestSchema>;
