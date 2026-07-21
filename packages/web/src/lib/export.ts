import type { ExportFormat, RunReport } from '../types/domain';

function download(filename: string, content: string, mime: string) {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.click();
	URL.revokeObjectURL(url);
}

export function exportReport(report: RunReport, format: ExportFormat): void {
	if (format === 'json') {
		download(
			`rum-load-lab-${report.runId}.json`,
			JSON.stringify(report, null, 2),
			'application/json',
		);
		return;
	}

	const rows = [
		['endpoint', 'sent', 'succeeded', 'failed', 'p95_ms'],
		...report.endpoints.map((row) => [
			row.name,
			String(row.sent),
			String(row.succeeded),
			String(row.failed),
			String(row.latency.p95),
		]),
	];
	const csv = rows
		.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))
		.join('\n');
	download(`rum-load-lab-${report.runId}.csv`, csv, 'text/csv');
}
