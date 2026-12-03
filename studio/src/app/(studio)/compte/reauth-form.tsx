"use client";

import { useActionState } from "react";
import { Input } from "@/ui/components/ui/input";
import { Button } from "@studio/ui/button";
import { FormField } from "@studio/ui/form-field";
import { reauthenticateAction, type ReauthState } from "./reauth-actions";

const initialState: ReauthState = { status: "idle" };

export function ReauthForm() {
	const [state, formAction, pending] = useActionState(reauthenticateAction, initialState);
	return (
		<form action={formAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
			<div className="min-w-0 flex-1">
				<FormField
					id="reauth-password"
					label="Mot de passe"
					error={state.status === "error" ? state.message : undefined}
				>
					<Input name="password" type="password" autoComplete="current-password" className="rounded-md" />
				</FormField>
			</div>
			<Button type="submit" size="sm" className="h-11" disabled={pending}>
				{pending ? "Vérification…" : "Confirmer mon identité"}
			</Button>
			<p className="sr-only" role="status" aria-live="polite">
				{state.status === "success" ? "Identité confirmée." : ""}
			</p>
		</form>
	);
}
