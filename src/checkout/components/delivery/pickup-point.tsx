"use client";

import { type FC } from "react";
import { Clock, Info, MapPin, Store } from "lucide-react";
import { useTranslations } from "next-intl";

type PickupAddress = {
	streetAddress1?: string | null;
	streetAddress2?: string | null;
	city?: string | null;
};

/** The shop's pickup point: name, address (once Saleor set it), hours and instructions. */
export const PickupPoint: FC<{
	name: string;
	hours: string;
	instructions: string;
	address?: PickupAddress | null;
	note?: string;
}> = ({ name, hours, instructions, address, note }) => {
	const t = useTranslations("checkout.delivery");
	const street = [address?.streetAddress1, address?.streetAddress2].filter(Boolean).join(", ");
	return (
		<div className="space-y-3 rounded-lg border border-border p-4" data-testid="pickup-point">
			<div className="flex items-start justify-between gap-3">
				<p className="flex items-center gap-2 font-medium">
					<Store className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
					{name}
				</p>
				<span className="font-medium text-hibiscus">{t("pickupFree")}</span>
			</div>
			{street || address?.city ? (
				<p className="flex items-start gap-2 text-sm text-muted-foreground">
					<MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					<span>
						{street}
						{street && address?.city ? <br /> : null}
						{address?.city}
					</span>
				</p>
			) : null}
			{hours ? (
				<p className="flex items-start gap-2 text-sm text-muted-foreground">
					<Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					<span className="whitespace-pre-line">
						<span className="sr-only">{t("pickupHours")} : </span>
						{hours}
					</span>
				</p>
			) : null}
			{instructions ? (
				<p className="flex items-start gap-2 text-sm text-muted-foreground">
					<Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					<span className="whitespace-pre-line">
						<span className="sr-only">{t("pickupInstructions")} : </span>
						{instructions}
					</span>
				</p>
			) : null}
			{note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
		</div>
	);
};
