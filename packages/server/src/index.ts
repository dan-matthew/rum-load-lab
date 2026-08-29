import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createApp } from './app.js';
import { parseEnv } from './env.js';
import { ExperimentManager } from './experiment/manager.js';
import { openLabDatabase, SqliteUnavailableError } from './experiment/store.js';
import { RunManager } from './run/manager.js';
import { redactUnknown } from './safety/redact.js';

const env = parseEnv();
const runManager = new RunManager(env);
const experimentManager = createExperimentManager();
const app = createApp({ env, runManager, experimentManager });

function createExperimentManager(): ExperimentManager | null {
	try {
		return new ExperimentManager(env, openLabDatabase(env.SQLITE_PATH));
	} catch (error) {
		if (error instanceof SqliteUnavailableError) {
			console.warn(`Experiment sessions disabled: ${error.message}`);
			return null;
		}
		throw error;
	}
}

if (env.NODE_ENV === 'production') {
	const webDist = path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));
	app.use('/*', serveStatic({ root: webDist }));
	app.get('*', serveStatic({ path: path.join(webDist, 'index.html') }));
}

const server = serve(
	{
		fetch: app.fetch,
		hostname: env.HOST,
		port: env.PORT,
	},
	(info) => {
		console.log(`RUM Load Lab server listening on http://${info.address}:${info.port}`);
	},
);

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
	if (shuttingDown) {
		return;
	}
	shuttingDown = true;
	console.log(`Received ${signal}, shutting down gracefully…`);

	await new Promise<void>((resolve) => {
		server.close(() => resolve());
	});

	process.exit(0);
}

process.on('SIGINT', () => {
	void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
	void shutdown('SIGTERM');
});

process.on('uncaughtException', (error) => {
	console.error('Uncaught exception:', redactUnknown(error));
	process.exit(1);
});

process.on('unhandledRejection', (reason) => {
	console.error('Unhandled rejection:', redactUnknown(reason));
	process.exit(1);
});

export { app, env, runManager, server };
