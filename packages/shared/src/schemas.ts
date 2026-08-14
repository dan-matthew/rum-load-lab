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
			}),
		method: HttpMethodSchema,
		body: z.string().optional(),
		xsrfTokenOverride: z.string().optional(),
		credentialPairs: z.array(CredentialPairSchema).optional(),
		customHeaders: z.array(CustomHeaderSchema).optional(),
		weight: z.number().positive('Weight must be a positive number'),
		enabled: z.boolean(),
	})
	.superRefine((endpoint, ctx) => {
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
		.max(128, 'Iterable-Client value must be 128 characters or fewer')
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
