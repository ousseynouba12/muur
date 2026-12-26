import { useTranslations } from "next-intl";
import { Check, Truck } from "lucide-react";
import { cn, formatMoney } from "@/lib/utils";
import { freeDeliveryProgress, type FreeDeliveryStatus } from "@/lib/merchant-settings/free-delivery";

/**
 * « Livraison offerte partout au Sénégal » progress (cart drawer and cart page). The status is
 * computed on the server with the checkout's own calculation (original subtotal of the items that
 * need delivery, Saleor's figures) — no login, address or zone needed. Renders nothing when the
 * policy is off or nothing in the cart needs delivery (gift cards only).
 */
export function FreeDeliveryProgress({
	status,
	currency,
	intlLocale,
	className,
}: {
	status: FreeDeliveryStatus | null;
	currency: string;
	intlLocale: string;
	className?: string;
}) {
	const t = useTranslations("cart.freeDelivery");
	if (!status || (status.kind !== "below" && status.kind !== "reached")) return null;
	const reached = status.kind === "reached";
	const percent = Math.round(freeDeliveryProgress(status) * 100);
	return (
		<div className={cn("text-sm", className)} data-testid="free-delivery-progress" data-state={status.kind}>
			<p className="mb-2 flex items-start gap-2" aria-live="polite">
				{reached ? (
					<Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
				) : (
					<Truck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
				)}
				<span className={cn(reached && "font-medium text-primary")}>
					{reached
						? t("reached")
						: t("below", { amount: formatMoney(status.remaining, currency, intlLocale) })}
				</span>
			</p>
			<div
				className="h-1.5 overflow-hidden rounded-full bg-secondary"
				role="progressbar"
				aria-label={t("progressLabel")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
			>
				<div
					className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
					style={{ width: `${percent}%` }}
				/>
			</div>
		</div>
	);
}
