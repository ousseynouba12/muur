"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ManualSettlementMethodView } from "@/lib/manual-settlement";
import { cn } from "@/lib/utils";
import { PaymentBrandLogo } from "./payment-brand-logo";

type CopyState = "idle" | "copied" | "failed";

async function copyText(value: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(value);
			return true;
		}
	} catch {
		// Fall through to the legacy path (insecure context, denied permission).
	}
	try {
		const field = document.createElement("textarea");
		field.value = value;
		field.setAttribute("readonly", "");
		field.style.position = "fixed";
		field.style.opacity = "0";
		document.body.appendChild(field);
		field.select();
		const ok = document.execCommand("copy");
		field.remove();
		return ok;
	} catch {
		return false;
	}
}

/**
 * One mobile-money method on the order page: official logo (when supplied), name,
 * account holder, receiving number and a copy button. Neutral Bissap card — brand colours
 * appear only inside the logo itself.
 */
export function SettlementMethodCard({ method }: { method: ManualSettlementMethodView }) {
	const t = useTranslations("checkout.settlement");
	const [state, setState] = useState<CopyState>("idle");
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

	const onCopy = async () => {
		const ok = await copyText(method.phoneCopy);
		setState(ok ? "copied" : "failed");
		if (timer.current) clearTimeout(timer.current);
		timer.current = setTimeout(() => setState("idle"), 2500);
	};

	return (
		<li className="flex items-center gap-3 rounded-card border border-border bg-card p-4">
			<PaymentBrandLogo brand={method.id} className="h-10 rounded-lg" />
			<div className="min-w-0 flex-1">
				<p className="text-sm font-semibold text-foreground">{method.label}</p>
				{method.holderName ? (
					<p className="break-words text-xs text-muted-foreground">
						<span className="sr-only">{t("holderLabel")} </span>
						{method.holderName}
					</p>
				) : null}
				<p className="mt-0.5 whitespace-nowrap font-medium tabular-nums text-foreground sm:tracking-wide">
					<span className="sr-only">{t("numberLabel", { method: method.label })} </span>
					{method.phoneDisplay}
				</p>
			</div>
			<button
				type="button"
				onClick={onCopy}
				className={cn(
					"inline-flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:px-3.5",
					state === "copied"
						? "border-primary bg-primary text-primary-foreground"
						: "border-border bg-background text-foreground hover:border-primary/50",
				)}
				aria-label={t("copyNumberAria", { method: method.label, number: method.phoneDisplay })}
			>
				{state === "copied" ? (
					<Check className="h-4 w-4" aria-hidden="true" />
				) : (
					<Copy className="h-4 w-4" aria-hidden="true" />
				)}
				{/* Icon-only below sm so the number stays on one line; the accessible name is the aria-label. */}
				<span className="hidden sm:inline">{state === "copied" ? t("copied") : t("copy")}</span>
			</button>
			<span className="sr-only" role="status" aria-live="polite">
				{state === "copied"
					? t("copiedAnnouncement", { method: method.label })
					: state === "failed"
						? t("copyFailed")
						: ""}
			</span>
		</li>
	);
}
