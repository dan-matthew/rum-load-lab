import { EndpointCard } from './EndpointCard';
import { EmptyState } from '../common/EmptyState';
import { Button } from '../common/Button';
import type { EndpointListProps } from '../../types/props';
import styles from './EndpointList.module.css';

export function EndpointList({
	endpoints,
	onAdd,
	onEdit,
	onDuplicate,
	onDelete,
	onToggleEnabled,
	weightPercents,
}: EndpointListProps) {
	if (!endpoints.length) {
		return (
			<EmptyState
				title="No endpoints yet"
				description={
					<>
						<p>
							An endpoint is one HTTPS request configuration—URL, method, body, and traffic weight.
						</p>
						<p>Add multiple endpoints to simulate different parts of Iterable at the same time.</p>
					</>
				}
				action={
					<Button variant="primary" size="lg" onClick={onAdd}>
						Add endpoint
					</Button>
				}
			/>
		);
	}

	return (
		<section className={styles.section} aria-label="Endpoints">
			<div className={styles.header}>
				<h2>Endpoints</h2>
				<Button variant="secondary" onClick={onAdd}>
					Add endpoint
				</Button>
			</div>
			<div className={styles.list}>
				{endpoints.map((endpoint) => (
					<EndpointCard
						key={endpoint.id}
						endpoint={endpoint}
						weightPercent={weightPercents[endpoint.id] ?? 0}
						onEdit={() => onEdit(endpoint.id)}
						onDuplicate={() => onDuplicate(endpoint.id)}
						onDelete={() => onDelete(endpoint.id)}
						onToggleEnabled={(enabled) => onToggleEnabled(endpoint.id, enabled)}
					/>
				))}
			</div>
		</section>
	);
}
