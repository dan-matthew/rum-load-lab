import { describe, expect, it } from 'vitest';
import type { ExperimentTargetMetadata } from '../harvest/types.js';
import type { ExperimentRecord } from './types.js';
import { getExperiment, insertExperiment, insertSession, openLabDatabase } from './store.js';

const TARGET: ExperimentTargetMetadata = {
	id: '3273:22535',
	orgId: 3273,
	orgName: 'TaxSlayer',
	adminEmail: 'admin@example.com',
	projectId: 22535,
	projectName: 'TaxSlayer',
	label: 'TaxSlayer · TaxSlayer',
};

function experimentRecord(id: string): Omit<ExperimentRecord, 'arms' | 'targets'> {
	return {
		id,
		sessionId: 'session-1',
		name: `Phase 1 of Health A/B ${id}`,
		roundCount: 1,
		timeoutMs: 300_000,
		selectors: [],
		suite: {
			requestsPerHour: 350,
			dryRun: false,
			seed: 'seed',
			sameTargetMinGapMs: 3_600_000,
		},
		status: 'idle',
		startedAt: null,
		finishedAt: null,
		createdAt: Date.now(),
	};
}

describe('experiment store', () => {
	it('reuses the same org/project across repeated experiments', () => {
		const db = openLabDatabase(':memory:');
		insertSession(db, {
			id: 'session-1',
			name: 'Phase 1',
			clientPrefix: 'u6b2o',
			datadogDashboardUrl: null,
			createdAt: Date.now(),
		});

		insertExperiment(db, experimentRecord('exp-1'), [], [TARGET]);
		insertExperiment(db, experimentRecord('exp-2'), [], [TARGET]);

		expect(getExperiment(db, 'exp-1')?.targets).toEqual([TARGET]);
		expect(getExperiment(db, 'exp-2')?.targets).toEqual([TARGET]);
		expect(getExperiment(db, 'exp-1')?.suite?.sameTargetMinGapMs).toBe(3_600_000);
	});

	it('rejects a duplicate target inside one experiment', () => {
		const db = openLabDatabase(':memory:');
		insertSession(db, {
			id: 'session-1',
			name: 'Phase 1',
			clientPrefix: 'u6b2o',
			datadogDashboardUrl: null,
			createdAt: Date.now(),
		});

		expect(() => insertExperiment(db, experimentRecord('exp-1'), [], [TARGET, TARGET])).toThrow();
		// The failed insert must not leave the experiment behind.
		expect(getExperiment(db, 'exp-1')).toBeNull();
	});
});
