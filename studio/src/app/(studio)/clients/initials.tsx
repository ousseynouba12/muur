import { cn } from "@/lib/utils";
import { initials } from "@studio/lib/customers/rules";

/** Avatar placeholder: the customer's initials (no photo is stored). */
export function Initials({
	person,
	large = false,
}: {
	person: { firstName?: string; lastName?: string; email?: string };
	large?: boolean;
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"flex shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-foreground",
				large ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm",
			)}
		>
			{initials(person)}
		</span>
	);
}
