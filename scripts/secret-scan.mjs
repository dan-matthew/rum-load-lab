import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.turbo']);

const IGNORE_FILES = new Set(['package-lock.json']);

const PATTERNS = [
	{ name: 'iterable_session', re: /ITERABLE_SESSION\s*=\s*[A-Za-z0-9._-]{8,}/i },
	{ name: 'xsrf_token', re: /X-XSRF-TOKEN['":\s]+[A-Za-z0-9._-]{8,}/i },
	{ name: 'aws_key', re: /AKIA[0-9A-Z]{16}/ },
	{ name: 'private_key', re: /-----BEGIN (RSA |EC )?PRIVATE KEY-----/ },
	{ name: 'github_token', re: /ghp_[A-Za-z0-9]{20,}/ },
];

function walk(dir, files = []) {
	for (const entry of readdirSync(dir)) {
		if (IGNORE_DIRS.has(entry)) continue;
		const full = path.join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) walk(full, files);
		else files.push(full);
	}
	return files;
}

const findings = [];
for (const file of walk(root)) {
	const rel = path.relative(root, file);
	if (IGNORE_FILES.has(path.basename(file))) continue;
	if (rel.startsWith('.env') && !rel.endsWith('.example')) continue;
	let text;
	try {
		text = readFileSync(file, 'utf8');
	} catch {
		continue;
	}
	if (rel.includes('.test.') || rel.endsWith('.test.ts') || rel.endsWith('.test.tsx')) continue;
	for (const { name, re } of PATTERNS) {
		if (re.test(text)) findings.push({ file: rel, pattern: name });
	}
}

if (findings.length) {
	console.error('Secret scan failed:');
	for (const f of findings) console.error(`  ${f.file} (${f.pattern})`);
	process.exit(1);
}

console.log('Secret scan passed.');
