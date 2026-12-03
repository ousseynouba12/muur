import { Clock, type LucideIcon } from "lucide-react";
import { Card } from "./card";
import { EmptyState } from "./empty-state";

/** Protected placeholder for a module scheduled in a later phase (no fake data). */
export function ModulePlaceholder({
	title = "Module en préparation",
	description,
	icon = Clock,
}: {
	title?: string;
	description: string;
	icon?: LucideIcon;
}) {
	return (
		<Card>
			<EmptyState icon={icon} title={title} description={description} />
		</Card>
	);
}
