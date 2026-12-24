import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import type { PricingRecovery } from "@studio/lib/delivery/operations";
import { PricingRecoveryButton } from "./pricing-recovery-button";

/**
 * What the automatic pricing recovery found (Studio home, order pages, « Livraison »): a leftover
 * temporary listing it withdrew, one it could not withdraw (one-click « Retirer »), an operation
 * still in progress, and requests whose last pricing must be checked again.
 */
export function PricingRecoveryNotice({ recovery }: { recovery: PricingRecovery }) {
	if (recovery.status !== "ok") return null;
	const { removed, failed, inProgress, interrupted } = recovery;
	if (!removed.length && !failed.length && !inProgress.length && !interrupted.length) return null;
	const box = (tone: "warning" | "info") =>
		`mb-4 flex items-start gap-2.5 rounded-lg border p-3 text-sm ${tone === "warning" ? "border-warning/30 bg-warning/5 text-foreground" : "bg-surface border-border text-foreground"}`;
	return (
		<div data-testid="pricing-recovery">
			{failed.length ? (
				<div className={box("warning")} role="alert">
					<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
					<div className="space-y-2">
						<p>
							<strong className="font-semibold">Un tarif temporaire est resté actif</strong> («{" "}
							{failed.join(", ")} ») après une tarification interrompue. La caisse ne le propose pas, mais
							retirez-le.
						</p>
						<PricingRecoveryButton />
					</div>
				</div>
			) : null}
			{inProgress.length ? (
				<div className={box("info")}>
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					<div className="space-y-2">
						<p>
							Une tarification de livraison est en cours (« {inProgress.join(", ")} »). Si elle a été
							interrompue, son tarif temporaire sera retiré automatiquement d&apos;ici une minute.
						</p>
						<PricingRecoveryButton />
					</div>
				</div>
			) : null}
			{removed.length ? (
				<div className={box("info")}>
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					<p>
						Un tarif temporaire resté actif après une tarification interrompue a été retiré automatiquement («{" "}
						{removed.join(", ")} »). Aucune commande n&apos;a été modifiée.
					</p>
				</div>
			) : null}
			{interrupted.length ? (
				<div className={box("warning")}>
					<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
					<p>
						<strong className="font-semibold">Tarification à vérifier :</strong>{" "}
						{interrupted.map((number, index) => (
							<span key={number}>
								{index > 0 ? ", " : ""}
								<Link
									href={`/commandes/${number}`}
									className="font-medium text-hibiscus underline underline-offset-2"
								>
									commande n° {number}
								</Link>
							</span>
						))}
						. Ouvrez la commande et utilisez « Vérifier à nouveau ».
					</p>
				</div>
			) : null}
		</div>
	);
}
