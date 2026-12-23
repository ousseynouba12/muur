"use client";

import { useState } from "react";
import { BellRing } from "lucide-react";
import { checkThreshold, MAX_LOW_STOCK_THRESHOLD } from "@studio/lib/inventory/rules";
import { Button } from "@studio/ui/button";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { setLowStockThresholdAction } from "./actions";

/** Shop-wide low-stock threshold (Saleor channel metadata; one value for all of Studio). */
export function ThresholdDialog({ threshold }: { threshold: number }) {
	const [value, setValue] = useState(String(threshold));
	const checked = checkThreshold(value);
	return (
		<FormDialog
			trigger={
				<Button type="button" size="sm" variant="outline-solid">
					<BellRing className="h-4 w-4" aria-hidden="true" />
					Seuil d&apos;alerte : {threshold}
				</Button>
			}
			title="Seuil d'alerte de stock"
			description="Une déclinaison passe « Stock faible » quand il lui reste entre 1 et ce nombre d'unités disponibles. Le réglage vaut pour toute la boutique : stocks, produits et vue d'ensemble."
			submitLabel="Enregistrer le seuil"
			submitDisabled={!checked.ok || Number(value) === threshold}
			onOpen={() => setValue(String(threshold))}
			onSubmit={() => setLowStockThresholdAction(value)}
		>
			{() => (
				<FormField
					id="threshold"
					label="Unités disponibles ou moins"
					hint={`Nombre entier de 0 à ${MAX_LOW_STOCK_THRESHOLD}. 0 : seules les ruptures sont signalées.`}
					error={checked.ok ? undefined : checked.message}
				>
					<Input
						inputMode="numeric"
						value={value}
						onChange={(event) => setValue(event.target.value)}
						className="h-10 w-32 tabular-nums"
					/>
				</FormField>
			)}
		</FormDialog>
	);
}
