"use client";

import { useActionState } from "react";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import { Label } from "@/ui/components/ui/label";
import { signInAction, type SignInState } from "./actions";

const initialState: SignInState = { status: "idle" };

export function SignInForm({ next, notice }: { next: string; notice: string | null }) {
	const [state, formAction, pending] = useActionState(signInAction, initialState);
	const error = state.status === "error" ? state.message : null;

	return (
		<form action={formAction} className="space-y-5" noValidate>
			<input type="hidden" name="suivant" value={next} />

			<div className="space-y-2">
				<Label htmlFor="email">Adresse e-mail</Label>
				<Input
					id="email"
					name="email"
					type="email"
					autoComplete="username"
					inputMode="email"
					required
					defaultValue={state.status === "error" ? state.email : ""}
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? "sign-in-error" : undefined}
				/>
			</div>

			<div className="space-y-2">
				<Label htmlFor="password">Mot de passe</Label>
				<Input
					id="password"
					name="password"
					type="password"
					autoComplete="current-password"
					required
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? "sign-in-error" : undefined}
				/>
			</div>

			<div aria-live="polite" className="min-h-[1.25rem]">
				{error ? (
					<p id="sign-in-error" role="alert" className="text-sm text-destructive">
						{error}
					</p>
				) : notice ? (
					<p className="text-sm text-muted-foreground">{notice}</p>
				) : null}
			</div>

			<Button type="submit" className="w-full" disabled={pending}>
				{pending ? "Connexion…" : "Se connecter"}
			</Button>
		</form>
	);
}
