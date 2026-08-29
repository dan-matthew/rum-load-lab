import { z } from 'zod';

const schema = z.object({
	NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
	PORT: z.coerce.number().default(3747),
	HOST: z.string().default('127.0.0.1'),
	MAX_REQUESTS_PER_HOUR: z.coerce.number().positive().default(500),
	SQLITE_PATH: z.string().default('.data/rum-load-lab.sqlite'),
	ALLOWED_HOSTNAMES: z
		.string()
		.default('app.iterable.com,boss.prd-itbl.co')
		.transform((value) =>
			value
				.split(',')
				.map((host) => host.trim().toLowerCase())
				.filter(Boolean),
		),
});

export type AppEnv = z.infer<typeof schema> & {
	allowedHostnames: string[];
};

export function parseEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
	const parsed = schema.safeParse(source);
	if (!parsed.success) {
		console.error('Invalid environment variables', parsed.error.flatten());
		process.exit(1);
	}
	return {
		...parsed.data,
		allowedHostnames: parsed.data.ALLOWED_HOSTNAMES,
	};
}

export const env = parseEnv();
