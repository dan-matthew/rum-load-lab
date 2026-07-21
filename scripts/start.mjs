import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import open from 'open';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 3747);
const host = process.env.HOST ?? '127.0.0.1';
const url = `http://${host}:${port}`;

function run(cmd, args, env = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, {
			cwd: root,
			stdio: 'inherit',
			env: { ...process.env, ...env },
			shell: process.platform === 'win32',
		});
		child.on('exit', (code) => {
			if (code === 0) resolve();
			else reject(new Error(`${cmd} exited with code ${code}`));
		});
	});
}

async function waitForPort(maxAttempts = 60) {
	for (let i = 0; i < maxAttempts; i++) {
		const ok = await new Promise((resolve) => {
			const socket = createConnection({ port, host }, () => {
				socket.end();
				resolve(true);
			});
			socket.on('error', () => resolve(false));
		});
		if (ok) return;
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error(`Server did not become ready at ${url}`);
}

console.log('Building RUM Load Lab…');
await run('npm', ['run', 'build']);

console.log(`Starting server on ${url}…`);
const server = spawn('npm', ['run', 'start', '-w', '@rum-load-lab/server'], {
	cwd: root,
	stdio: 'inherit',
	env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOST: host },
	shell: process.platform === 'win32',
	detached: false,
});

process.on('SIGINT', () => {
	server.kill('SIGTERM');
	process.exit(0);
});
process.on('SIGTERM', () => {
	server.kill('SIGTERM');
	process.exit(0);
});

await waitForPort();
console.log(`\nRUM Load Lab is ready at ${url}\n`);
try {
	await open(url);
} catch {
	console.log('Could not open browser automatically. Open the URL above manually.');
}

await new Promise((resolve) => server.on('exit', resolve));
