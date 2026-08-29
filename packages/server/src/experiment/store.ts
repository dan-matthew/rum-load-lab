import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
	ArmSample,
	ExperimentArm,
	ExperimentRecord,
	ExperimentRound,
	LabSession,
	ResponseSelector,
} from './types.js';
import type { ExperimentTargetMetadata } from '../harvest/types.js';
import type { EndpointConfig } from '../types.js';

export class SqliteUnavailableError extends Error {
	constructor() {
		super(
			`Experiment sessions need the built-in node:sqlite module (Node 24+). This process is Node ${process.version}. Run "nvm use" to pick up .nvmrc, then restart.`,
		);
		this.name = 'SqliteUnavailableError';
	}
}

/**
 * Resolved at call time, not import time: on Node < 22.5 a static
 * `node:sqlite` import kills the whole server, including the load-run path.
 */
function loadSqlite(): typeof import('node:sqlite') {
	const builtin =
		typeof process.getBuiltinModule === 'function'
			? process.getBuiltinModule('node:sqlite')
			: undefined;
	if (!builtin) throw new SqliteUnavailableError();
	return builtin;
}

export function openLabDatabase(sqlitePath: string): DatabaseSync {
	const { DatabaseSync } = loadSqlite();
	if (sqlitePath !== ':memory:') {
		mkdirSync(path.dirname(sqlitePath), { recursive: true });
	}
	const db = new DatabaseSync(sqlitePath);
	db.exec('PRAGMA journal_mode = WAL;');
	db.exec('PRAGMA foreign_keys = ON;');
	migrate(db);
	return db;
}

function migrate(db: DatabaseSync): void {
	db.exec(`
		CREATE TABLE IF NOT EXISTS sessions (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			client_prefix TEXT NOT NULL UNIQUE,
			datadog_dashboard_url TEXT,
			created_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS experiments (
			id TEXT PRIMARY KEY,
			session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			round_count INTEGER NOT NULL,
			timeout_ms INTEGER NOT NULL,
			selectors_json TEXT NOT NULL,
			suite_enabled INTEGER NOT NULL DEFAULT 0,
			suite_dry_run INTEGER NOT NULL DEFAULT 0,
			requests_per_hour REAL,
			random_seed TEXT,
			same_target_min_gap_ms INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL,
			started_at INTEGER,
			finished_at INTEGER,
			created_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS arms (
			id TEXT PRIMARY KEY,
			experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
			slug TEXT NOT NULL,
			role TEXT NOT NULL,
			group_name TEXT NOT NULL DEFAULT 'default',
			name TEXT NOT NULL,
			iterable_client TEXT NOT NULL,
			endpoint_json TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS experiment_targets (
			id TEXT NOT NULL,
			experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
			org_id INTEGER NOT NULL,
			org_name TEXT NOT NULL,
			admin_email TEXT NOT NULL,
			project_id INTEGER NOT NULL,
			project_name TEXT NOT NULL,
			label TEXT NOT NULL,
			PRIMARY KEY (experiment_id, id)
		);
		CREATE TABLE IF NOT EXISTS rounds (
			id TEXT PRIMARY KEY,
			experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
			round_index INTEGER NOT NULL,
			started_at INTEGER NOT NULL,
			finished_at INTEGER
		);
		CREATE TABLE IF NOT EXISTS arm_samples (
			id TEXT PRIMARY KEY,
			round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
			arm_id TEXT NOT NULL REFERENCES arms(id) ON DELETE CASCADE,
			iterable_client TEXT NOT NULL,
			status_code INTEGER,
			status_class TEXT NOT NULL,
			latency_ms REAL NOT NULL,
			prelude_latency_ms REAL,
			primary_latency_ms REAL,
			error_message TEXT,
			selected_json TEXT NOT NULL,
			started_at INTEGER NOT NULL,
			ended_at INTEGER NOT NULL
		);
	`);
	addColumnIfMissing(db, 'arm_samples', 'target_id', 'TEXT');
	addColumnIfMissing(db, 'arm_samples', 'target_label', 'TEXT');
	addColumnIfMissing(db, 'arm_samples', 'org_id', 'INTEGER');
	addColumnIfMissing(db, 'arm_samples', 'project_id', 'INTEGER');
	addColumnIfMissing(db, 'arm_samples', 'outbound_request_count', 'INTEGER NOT NULL DEFAULT 1');
	addColumnIfMissing(db, 'arm_samples', 'steps_json', `TEXT NOT NULL DEFAULT '[]'`);
	addColumnIfMissing(db, 'experiments', 'suite_enabled', 'INTEGER NOT NULL DEFAULT 0');
	addColumnIfMissing(db, 'experiments', 'suite_dry_run', 'INTEGER NOT NULL DEFAULT 0');
	addColumnIfMissing(db, 'experiments', 'requests_per_hour', 'REAL');
	addColumnIfMissing(db, 'experiments', 'random_seed', 'TEXT');
	addColumnIfMissing(db, 'experiments', 'same_target_min_gap_ms', 'INTEGER NOT NULL DEFAULT 0');
	addColumnIfMissing(db, 'arms', 'group_name', `TEXT NOT NULL DEFAULT 'default'`);
	widenExperimentTargetKey(db);
}

/**
 * A target id is `orgId:projectId`, so an `id`-only primary key allowed each
 * account into exactly one experiment for the lifetime of the database. Rebuild
 * older databases with the key that was always intended.
 */
function widenExperimentTargetKey(db: DatabaseSync): void {
	const columns = db.prepare(`PRAGMA table_info(experiment_targets)`).all() as Array<{
		pk: number;
	}>;
	if (columns.filter((column) => column.pk > 0).length > 1) return;

	// PRAGMA foreign_keys is a no-op inside a transaction, so it toggles outside.
	db.exec('PRAGMA foreign_keys = OFF');
	try {
		db.exec('BEGIN');
		db.exec(`
			CREATE TABLE experiment_targets_rebuild (
				id TEXT NOT NULL,
				experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
				org_id INTEGER NOT NULL,
				org_name TEXT NOT NULL,
				admin_email TEXT NOT NULL,
				project_id INTEGER NOT NULL,
				project_name TEXT NOT NULL,
				label TEXT NOT NULL,
				PRIMARY KEY (experiment_id, id)
			);
			INSERT INTO experiment_targets_rebuild
				SELECT id, experiment_id, org_id, org_name, admin_email,
				       project_id, project_name, label
				FROM experiment_targets;
			DROP TABLE experiment_targets;
			ALTER TABLE experiment_targets_rebuild RENAME TO experiment_targets;
		`);
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	} finally {
		db.exec('PRAGMA foreign_keys = ON');
	}
}

function addColumnIfMissing(
	db: DatabaseSync,
	table: string,
	column: string,
	definition: string,
): void {
	const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
	if (!columns.some((item) => item.name === column)) {
		db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
	}
}

function asRecord(row: unknown): Record<string, unknown> {
	return row as Record<string, unknown>;
}

function parseEndpoint(json: string): EndpointConfig {
	return JSON.parse(json) as EndpointConfig;
}

function parseSelectors(json: string): ResponseSelector[] {
	return JSON.parse(json) as ResponseSelector[];
}

export function insertSession(db: DatabaseSync, session: LabSession): void {
	db.prepare(
		`INSERT INTO sessions (id, name, client_prefix, datadog_dashboard_url, created_at)
		 VALUES (?, ?, ?, ?, ?)`,
	).run(
		session.id,
		session.name,
		session.clientPrefix,
		session.datadogDashboardUrl,
		session.createdAt,
	);
}

export function updateSessionDashboard(
	db: DatabaseSync,
	sessionId: string,
	datadogDashboardUrl: string | null,
): void {
	db.prepare(`UPDATE sessions SET datadog_dashboard_url = ? WHERE id = ?`).run(
		datadogDashboardUrl,
		sessionId,
	);
}

export function listSessions(db: DatabaseSync): LabSession[] {
	const rows = db.prepare(`SELECT * FROM sessions ORDER BY created_at DESC`).all();
	return rows.map((row) => mapSession(asRecord(row)));
}

export function getSession(db: DatabaseSync, id: string): LabSession | null {
	const row = db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
	return row ? mapSession(asRecord(row)) : null;
}

function mapSession(row: Record<string, unknown>): LabSession {
	return {
		id: String(row.id),
		name: String(row.name),
		clientPrefix: String(row.client_prefix),
		datadogDashboardUrl: row.datadog_dashboard_url ? String(row.datadog_dashboard_url) : null,
		createdAt: Number(row.created_at),
	};
}

export function insertExperiment(
	db: DatabaseSync,
	experiment: Omit<ExperimentRecord, 'arms' | 'targets'>,
	arms: ExperimentArm[],
	targets: ExperimentTargetMetadata[],
): void {
	// One statement failing must not leave an experiment with partial arms or targets.
	db.exec('BEGIN');
	try {
		insertExperimentRows(db, experiment, arms, targets);
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

function insertExperimentRows(
	db: DatabaseSync,
	experiment: Omit<ExperimentRecord, 'arms' | 'targets'>,
	arms: ExperimentArm[],
	targets: ExperimentTargetMetadata[],
): void {
	db.prepare(
		`INSERT INTO experiments (
			id, session_id, name, round_count, timeout_ms, selectors_json,
			suite_enabled, suite_dry_run, requests_per_hour, random_seed, same_target_min_gap_ms,
			status, started_at, finished_at, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		experiment.id,
		experiment.sessionId,
		experiment.name,
		experiment.roundCount,
		experiment.timeoutMs,
		JSON.stringify(experiment.selectors),
		experiment.suite ? 1 : 0,
		experiment.suite?.dryRun ? 1 : 0,
		experiment.suite?.requestsPerHour ?? null,
		experiment.suite?.seed ?? null,
		experiment.suite?.sameTargetMinGapMs ?? 0,
		experiment.status,
		experiment.startedAt,
		experiment.finishedAt,
		experiment.createdAt,
	);
	const insertArm = db.prepare(
		`INSERT INTO arms (id, experiment_id, slug, role, group_name, name, iterable_client, endpoint_json)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	for (const arm of arms) {
		insertArm.run(
			arm.id,
			arm.experimentId,
			arm.slug,
			arm.role,
			arm.group,
			arm.name,
			arm.iterableClient,
			JSON.stringify(arm.endpoint),
		);
	}
	const insertTarget = db.prepare(
		`INSERT INTO experiment_targets (
			id, experiment_id, org_id, org_name, admin_email, project_id, project_name, label
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	for (const target of targets) {
		insertTarget.run(
			target.id,
			experiment.id,
			target.orgId,
			target.orgName,
			target.adminEmail,
			target.projectId,
			target.projectName,
			target.label,
		);
	}
}

export function updateExperimentStatus(
	db: DatabaseSync,
	id: string,
	status: ExperimentRecord['status'],
	times: { startedAt?: number | null; finishedAt?: number | null } = {},
): void {
	if (times.startedAt !== undefined && times.finishedAt !== undefined) {
		db.prepare(
			`UPDATE experiments SET status = ?, started_at = ?, finished_at = ? WHERE id = ?`,
		).run(status, times.startedAt, times.finishedAt, id);
		return;
	}
	if (times.startedAt !== undefined) {
		db.prepare(`UPDATE experiments SET status = ?, started_at = ? WHERE id = ?`).run(
			status,
			times.startedAt,
			id,
		);
		return;
	}
	if (times.finishedAt !== undefined) {
		db.prepare(`UPDATE experiments SET status = ?, finished_at = ? WHERE id = ?`).run(
			status,
			times.finishedAt,
			id,
		);
		return;
	}
	db.prepare(`UPDATE experiments SET status = ? WHERE id = ?`).run(status, id);
}

export function countOutboundRequestsSince(db: DatabaseSync, sinceMs: number): number {
	const row = db
		.prepare(
			`SELECT COALESCE(SUM(outbound_request_count), 0) AS n
			 FROM arm_samples WHERE started_at >= ?`,
		)
		.get(sinceMs);
	return Number(asRecord(row ?? { n: 0 }).n ?? 0);
}

export function listExperiments(db: DatabaseSync, sessionId?: string): ExperimentRecord[] {
	const rows = sessionId
		? db
				.prepare(`SELECT * FROM experiments WHERE session_id = ? ORDER BY created_at DESC`)
				.all(sessionId)
		: db.prepare(`SELECT * FROM experiments ORDER BY created_at DESC`).all();
	return rows.map((row) => mapExperiment(db, asRecord(row)));
}

export function getExperiment(db: DatabaseSync, id: string): ExperimentRecord | null {
	const row = db.prepare(`SELECT * FROM experiments WHERE id = ?`).get(id);
	return row ? mapExperiment(db, asRecord(row)) : null;
}

function mapExperiment(db: DatabaseSync, row: Record<string, unknown>): ExperimentRecord {
	const id = String(row.id);
	const armRows = db.prepare(`SELECT * FROM arms WHERE experiment_id = ?`).all(id);
	const targetRows = db
		.prepare(`SELECT * FROM experiment_targets WHERE experiment_id = ? ORDER BY rowid`)
		.all(id);
	return {
		id,
		sessionId: String(row.session_id),
		name: String(row.name),
		roundCount: Number(row.round_count),
		timeoutMs: Number(row.timeout_ms),
		selectors: parseSelectors(String(row.selectors_json)),
		suite: Number(row.suite_enabled ?? 0)
			? {
					requestsPerHour: Number(row.requests_per_hour),
					dryRun: Boolean(row.suite_dry_run),
					seed: String(row.random_seed),
					sameTargetMinGapMs: Number(row.same_target_min_gap_ms ?? 0),
				}
			: null,
		status: row.status as ExperimentRecord['status'],
		startedAt: row.started_at == null ? null : Number(row.started_at),
		finishedAt: row.finished_at == null ? null : Number(row.finished_at),
		createdAt: Number(row.created_at),
		arms: armRows.map((armRow) => {
			const arm = asRecord(armRow);
			return {
				id: String(arm.id),
				experimentId: String(arm.experiment_id),
				slug: String(arm.slug),
				role: arm.role as ExperimentArm['role'],
				group: String(arm.group_name ?? 'default'),
				name: String(arm.name),
				iterableClient: String(arm.iterable_client),
				endpoint: parseEndpoint(String(arm.endpoint_json)),
			};
		}),
		targets: targetRows.map((targetRow) => {
			const target = asRecord(targetRow);
			return {
				id: String(target.id),
				orgId: Number(target.org_id),
				orgName: String(target.org_name),
				adminEmail: String(target.admin_email),
				projectId: Number(target.project_id),
				projectName: String(target.project_name),
				label: String(target.label),
			};
		}),
	};
}

export function failInterruptedExperiments(db: DatabaseSync, finishedAt = Date.now()): void {
	db.prepare(
		`UPDATE experiments
		 SET status = 'failed', finished_at = ?
		 WHERE status IN ('starting', 'running', 'cancelling')`,
	).run(finishedAt);
}

export function insertRound(db: DatabaseSync, round: ExperimentRound): void {
	db.prepare(
		`INSERT INTO rounds (id, experiment_id, round_index, started_at, finished_at) VALUES (?, ?, ?, ?, ?)`,
	).run(round.id, round.experimentId, round.index, round.startedAt, round.finishedAt);
}

export function finishRound(db: DatabaseSync, roundId: string, finishedAt: number): void {
	db.prepare(`UPDATE rounds SET finished_at = ? WHERE id = ?`).run(finishedAt, roundId);
}

export function insertSample(db: DatabaseSync, sample: ArmSample): void {
	db.prepare(
		`INSERT INTO arm_samples (
			id, round_id, arm_id, target_id, target_label, org_id, project_id,
			iterable_client, status_code, status_class, latency_ms,
			prelude_latency_ms, primary_latency_ms, outbound_request_count, steps_json,
			error_message, selected_json, started_at, ended_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		sample.id,
		sample.roundId,
		sample.armId,
		sample.targetId,
		sample.targetLabel,
		sample.orgId,
		sample.projectId,
		sample.iterableClient,
		sample.statusCode,
		sample.statusClass,
		sample.latencyMs,
		sample.preludeLatencyMs,
		sample.primaryLatencyMs,
		sample.outboundRequestCount,
		JSON.stringify(sample.steps),
		sample.errorMessage,
		JSON.stringify(sample.selected),
		sample.startedAt,
		sample.endedAt,
	);
}

export function listRoundsWithSamples(
	db: DatabaseSync,
	experimentId: string,
): Array<ExperimentRound & { samples: ArmSample[] }> {
	const rounds = db
		.prepare(`SELECT * FROM rounds WHERE experiment_id = ? ORDER BY round_index ASC`)
		.all(experimentId)
		.map((row) => {
			const rec = asRecord(row);
			return {
				id: String(rec.id),
				experimentId: String(rec.experiment_id),
				index: Number(rec.round_index),
				startedAt: Number(rec.started_at),
				finishedAt: rec.finished_at == null ? null : Number(rec.finished_at),
			};
		});

	return rounds.map((round) => {
		const samples = db
			.prepare(`SELECT * FROM arm_samples WHERE round_id = ?`)
			.all(round.id)
			.map((row) => mapSample(asRecord(row)));
		return { ...round, samples };
	});
}

function mapSample(row: Record<string, unknown>): ArmSample {
	return {
		id: String(row.id),
		roundId: String(row.round_id),
		armId: String(row.arm_id),
		targetId: row.target_id == null ? null : String(row.target_id),
		targetLabel: row.target_label == null ? null : String(row.target_label),
		orgId: row.org_id == null ? null : Number(row.org_id),
		projectId: row.project_id == null ? null : Number(row.project_id),
		iterableClient: String(row.iterable_client),
		statusCode: row.status_code == null ? null : Number(row.status_code),
		statusClass: row.status_class as ArmSample['statusClass'],
		latencyMs: Number(row.latency_ms),
		preludeLatencyMs: row.prelude_latency_ms == null ? null : Number(row.prelude_latency_ms),
		primaryLatencyMs: row.primary_latency_ms == null ? null : Number(row.primary_latency_ms),
		outboundRequestCount: Number(row.outbound_request_count ?? 1),
		steps: JSON.parse(String(row.steps_json ?? '[]')) as ArmSample['steps'],
		errorMessage: row.error_message == null ? null : String(row.error_message),
		selected: JSON.parse(String(row.selected_json)) as Record<string, unknown>,
		startedAt: Number(row.started_at),
		endedAt: Number(row.ended_at),
	};
}
