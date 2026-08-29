/**
 * RUM Load Lab — Component prop interfaces.
 *
 * Central catalogue of the public prop surface for every major component so the
 * hierarchy is legible at a glance and components stay presentational (state is
 * owned by the store / hooks and passed down).
 */

import type { ReactNode } from 'react';
import type {
	AppReadiness,
	EndpointConfig,
	ExportFormat,
	HttpMethod,
	MetricsSnapshot,
	RequestResult,
	RunReport,
	RunStatus,
	SessionCredentials,
	TrafficBucket,
	TrafficConfig,
	ValidationIssue,
} from './domain';

/* --------------------------- shell & layout ----------------------------- */

export interface AppShellProps {
	readiness: AppReadiness;
	runStatus: RunStatus;
	children: ReactNode;
}

export interface HeaderProps {
	theme: 'dark' | 'light';
	onToggleTheme: () => void;
	credentialsConfigured: boolean;
	onOpenSession: () => void;
}

/** The single, state-dependent primary action rendered in the sticky bar. */
export interface PrimaryActionBarProps {
	readiness: AppReadiness;
	runStatus: RunStatus;
	/** Number of blocking issues, shown when readiness === "invalid-config". */
	issueCount?: number;
	onConfigureSession: () => void;
	onAddEndpoint: () => void;
	onReviewIssues: () => void;
	onReview: () => void; // opens Review Run confirmation
	onCancel: () => void;
	onViewReport: () => void;
	onRunAgain: () => void;
	busy?: boolean;
}

/* ------------------------------ primitives ------------------------------ */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	loading?: boolean;
	iconStart?: ReactNode;
	iconEnd?: ReactNode;
	fullWidth?: boolean;
}

export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral' | 'accent';

export interface BadgeProps {
	tone?: StatusTone;
	children: ReactNode;
	/** Renders a small leading status dot. */
	dot?: boolean;
}

export interface FieldProps {
	id: string;
	label: string;
	hint?: string;
	error?: string;
	required?: boolean;
	/** Collapses label into a compact inline layout. */
	layout?: 'stacked' | 'inline';
	children: ReactNode;
}

export interface MaskedFieldProps {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	hint?: string;
	error?: string;
	/** Show a "Clear" affordance that wipes the value. */
	clearable?: boolean;
	autoComplete?: 'off' | 'new-password';
}

export interface DrawerProps {
	open: boolean;
	title: string;
	onClose: () => void;
	/** Rendered in the sticky drawer footer (usually save/cancel). */
	footer?: ReactNode;
	width?: number;
	children: ReactNode;
}

export interface ModalProps {
	open: boolean;
	title: string;
	onClose: () => void;
	footer?: ReactNode;
	size?: 'sm' | 'md' | 'lg';
	children: ReactNode;
}

export interface EmptyStateProps {
	icon?: ReactNode;
	title: string;
	description: ReactNode;
	action?: ReactNode;
}

/* ------------------------------ session --------------------------------- */

export interface SessionConfigPanelProps {
	open: boolean;
	credentials: SessionCredentials;
	iterableClient: string;
	onIterableClientChange: (value: string) => void;
	onChange: (next: SessionCredentials) => void;
	onClear: () => void;
	onClose: () => void;
	/** True once at least the session cookie is present. */
	isConfigured: boolean;
}

export interface ImportConfigPanelProps {
	endpointCount: number;
	credentialPairCount: number;
	onImportEndpoints: (
		files: Array<{ name: string; text: string }>,
	) => { ok: true; summary: string } | { ok: false; error: string };
	onImportCredentials: (
		text: string,
	) => { ok: true; summary: string } | { ok: false; error: string };
}

/* ------------------------------ endpoints ------------------------------- */

export interface EndpointListProps {
	endpoints: EndpointConfig[];
	onAdd: () => void;
	onEdit: (id: string) => void;
	onDuplicate: (id: string) => void;
	onDelete: (id: string) => void;
	onToggleEnabled: (id: string, enabled: boolean) => void;
	onReorder: (fromIndex: number, toIndex: number) => void;
	/** Weight % keyed by endpoint id (derived across enabled endpoints). */
	weightPercents: Record<string, number>;
}

export interface EndpointCardProps {
	endpoint: EndpointConfig;
	weightPercent: number;
	onEdit: () => void;
	onDuplicate: () => void;
	onDelete: () => void;
	onToggleEnabled: (enabled: boolean) => void;
	dragHandleProps?: React.HTMLAttributes<HTMLElement>;
}

export interface EndpointEditorDrawerProps {
	open: boolean;
	/** null → creating a new endpoint. */
	endpoint: EndpointConfig | null;
	onSave: (endpoint: EndpointConfig) => void;
	onCancel: () => void;
}

export interface JsonBodyEditorProps {
	value: string;
	onChange: (value: string) => void;
	/** Parse/format errors surfaced under the editor. */
	error?: string;
	onFormat?: () => void;
	disabled?: boolean;
}

export interface HeadersEditorProps {
	headers: EndpointConfig['headers'];
	onChange: (headers: EndpointConfig['headers']) => void;
}

export interface MethodSelectProps {
	value: HttpMethod;
	onChange: (method: HttpMethod) => void;
}

export interface WeightInputProps {
	value: number;
	percent: number;
	onChange: (weight: number) => void;
}

/* --------------------------- traffic config ----------------------------- */

export interface TrafficConfigFormProps {
	config: TrafficConfig;
	onChange: (next: TrafficConfig) => void;
	/** Derived "≈ N requests over M" preview string. */
	projection: string;
}

export interface AdvancedSettingsProps {
	defaultOpen?: boolean;
	children: ReactNode;
}

export interface SliderInputProps {
	id: string;
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	unit?: string;
	hint?: string;
	onChange: (value: number) => void;
}

/* ----------------------------- review run ------------------------------- */

export interface ReviewRunModalProps {
	open: boolean;
	traffic: TrafficConfig;
	iterableClient: string;
	endpoints: EndpointConfig[];
	weightPercents: Record<string, number>;
	issues: ValidationIssue[];
	projection: string;
	/** User must tick this before Start enables. */
	acknowledged: boolean;
	onAcknowledgeChange: (value: boolean) => void;
	onConfirm: () => void;
	onCancel: () => void;
}

/* --------------------------- live dashboard ----------------------------- */

export interface LiveDashboardProps {
	metrics: MetricsSnapshot | null;
	recentResults: RequestResult[];
	connectionState: 'connecting' | 'open' | 'closed' | 'error';
	onCancel: () => void;
}

export interface MetricCardProps {
	label: string;
	value: string;
	sublabel?: string;
	tone?: StatusTone;
	/** Optional sparkline series. */
	spark?: number[];
}

export interface ProgressRingProps {
	/** 0–1 completion. */
	progress: number;
	label: string;
	sublabel?: string;
	status: RunStatus;
}

export interface LatencyChartProps {
	buckets: TrafficBucket[];
	latency: MetricsSnapshot['latency'];
}

export interface StatusDistributionProps {
	distribution: MetricsSnapshot['statusDistribution'];
	total: number;
}

export interface TrafficOverTimeChartProps {
	buckets: TrafficBucket[];
	targetRps: number;
}

export interface ActivityLogProps {
	results: RequestResult[];
	/** Cap rows kept in the DOM (virtualized/trimmed above this). */
	maxRows?: number;
	paused?: boolean;
	onTogglePause?: (paused: boolean) => void;
}

/* ------------------------------- report --------------------------------- */

export interface ReportViewProps {
	report: RunReport;
	onExport: (format: ExportFormat) => void;
	onRunAgain: () => void;
}

export interface EndpointResultsTableProps {
	rows: RunReport['endpoints'];
}
