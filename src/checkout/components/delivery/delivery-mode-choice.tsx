"use client";

import { type FC } from "react";
import { Store, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type DeliveryMode = "delivery" | "pickup";

/** « Livraison » or « Retrait » (shown only when the shop offers pickup). */
export const DeliveryModeChoice: FC<{ value: DeliveryMode; onChange: (mode: DeliveryMode) => void }> = ({
	value,
	onChange,
}) => {
	const t = useTranslations("checkout.delivery");
	const options: { mode: DeliveryMode; label: string; hint: string; Icon: typeof Truck }[] = [
		{ mode: "delivery", label: t("modeDelivery"), hint: t("modeDeliveryHint"), Icon: Truck },
		{ mode: "pickup", label: t("modePickup"), hint: t("modePickupHint"), Icon: Store },
	];
	return (
		<fieldset className="space-y-3">
			<legend className="mb-3 text-xl font-semibold">{t("modeTitle")}</legend>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
				{options.map(({ mode, label, hint, Icon }) => {
					const selected = value === mode;
					return (
						<label
							key={mode}
							className={cn(
								"flex cursor-pointer items-center gap-3 rounded-lg border p-4 transition-colors",
								"focus-within:ring-2 focus-within:ring-foreground focus-within:ring-offset-2",
								selected
									? "border-foreground bg-secondary/50"
									: "border-border hover:border-muted-foreground/50",
							)}
						>
							<input
								type="radio"
								name="deliveryMode"
								value={mode}
								checked={selected}
								onChange={() => onChange(mode)}
								className="sr-only"
							/>
							<span
								className={cn(
									"flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
									selected ? "border-foreground" : "border-muted-foreground/50",
								)}
								aria-hidden="true"
							>
								{selected ? <span className="h-2.5 w-2.5 rounded-full bg-foreground" /> : null}
							</span>
							<Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<span className="min-w-0">
								<span className="block font-medium">{label}</span>
								<span className="block text-sm text-muted-foreground">{hint}</span>
							</span>
						</label>
					);
				})}
			</div>
		</fieldset>
	);
};
