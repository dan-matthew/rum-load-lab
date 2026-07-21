import type { Clock } from '../types.js';

interface TimerEntry {
	id: number;
	at: number;
	fn: () => void;
}

export class FakeClock implements Clock {
	private time = 0;
	private nextId = 1;
	private timers: TimerEntry[] = [];

	now(): number {
		return this.time;
	}

	setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
		const id = this.nextId++;
		this.timers.push({ id, at: this.time + ms, fn });
		return id as unknown as ReturnType<typeof setTimeout>;
	}

	clearTimeout(id: ReturnType<typeof setTimeout>): void {
		this.timers = this.timers.filter((timer) => timer.id !== (id as unknown as number));
	}

	tick(ms: number): void {
		this.time += ms;
		const due = this.timers.filter((timer) => timer.at <= this.time).sort((a, b) => a.at - b.at);
		this.timers = this.timers.filter((timer) => timer.at > this.time);
		for (const timer of due) {
			timer.fn();
		}
	}

	async runAll(maxSteps = 10_000): Promise<void> {
		let steps = 0;
		while (this.timers.length > 0 && steps < maxSteps) {
			steps += 1;
			const next = this.timers.reduce(
				(min, timer) => (timer.at < min ? timer.at : min),
				Number.POSITIVE_INFINITY,
			);
			if (!Number.isFinite(next)) break;
			this.tick(Math.max(0, next - this.time));
			await Promise.resolve();
		}
	}
}
