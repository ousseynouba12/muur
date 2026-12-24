"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Info } from "lucide-react";
import { Button, studioButtonClassName } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { createCustomerAction } from "./actions";
import { AddressFields, EMPTY_ADDRESS, type AddressDraft } from "./address-fields";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

/** « Nouveau client »: a Saleor customer account, created without any e-mail to the customer. */
export function CustomerCreateForm() {
	const router = useRouter();
	const toast = useToast();
	const [person, setPerson] = useState({ firstName: "", lastName: "", email: "", phone: "" });
	const [withAddress, setWithAddress] = useState(false);
	const [billingToo, setBillingToo] = useState(true);
	const [address, setAddress] = useState<AddressDraft>(EMPTY_ADDRESS);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const inFlight = useRef(false);
	const requestId = useRef(newRequestId());
	const set = (key: keyof typeof person) => (event: React.ChangeEvent<HTMLInputElement>) =>
		setPerson({ ...person, [key]: event.target.value });

	async function submit(event: React.FormEvent) {
		event.preventDefault();
		if (inFlight.current) return;
		inFlight.current = true;
		setPending(true);
		setMessage(null);
		try {
			const result = await createCustomerAction({
				...person,
				requestId: requestId.current,
				withAddress,
				billingToo,
				address: withAddress
					? {
							...address,
							firstName: address.firstName || person.firstName,
							lastName: address.lastName || person.lastName,
						}
					: undefined,
			});
			if (!result.ok) {
				setErrors(result.fieldErrors ?? {});
				setMessage(result.message);
				return;
			}
			toast(result.message, "success");
			router.push(`/clients/${result.number}`);
		} catch {
			setMessage("La connexion a été interrompue. Vérifiez la liste des clients avant de réessayer.");
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	return (
		<form onSubmit={submit} noValidate className="space-y-6">
			<fieldset disabled={pending} className="min-w-0 space-y-6">
				<CardSection title="Coordonnées">
					<div className="grid gap-4 sm:grid-cols-2">
						<FormField id="firstName" label="Prénom" required error={errors.firstName}>
							<Input
								value={person.firstName}
								onChange={set("firstName")}
								autoComplete="off"
								className="h-10"
								maxLength={150}
							/>
						</FormField>
						<FormField id="lastName" label="Nom" required error={errors.lastName}>
							<Input
								value={person.lastName}
								onChange={set("lastName")}
								autoComplete="off"
								className="h-10"
								maxLength={150}
							/>
						</FormField>
						<FormField
							id="email"
							label="Adresse e-mail"
							required
							hint="Obligatoire pour un compte client. Elle ne pourra plus être modifiée depuis le Studio."
							error={errors.email}
						>
							<Input
								type="email"
								value={person.email}
								onChange={set("email")}
								autoComplete="off"
								className="h-10"
								maxLength={254}
							/>
						</FormField>
						<FormField
							id="phone"
							label="Téléphone"
							hint="Facultatif. Par exemple 77 123 45 67, ou +33 6 12 34 56 78."
							error={errors.phone}
						>
							<Input
								inputMode="tel"
								value={person.phone}
								onChange={set("phone")}
								autoComplete="off"
								className="h-10"
								maxLength={40}
							/>
						</FormField>
					</div>
				</CardSection>
				<CardSection title="Adresse" description="Facultative.">
					<label className="mb-4 flex items-center gap-2 text-sm text-foreground">
						<input
							type="checkbox"
							checked={withAddress}
							onChange={(event) => setWithAddress(event.target.checked)}
							className="h-4 w-4 accent-primary"
						/>
						Enregistrer une adresse de livraison
					</label>
					{withAddress ? (
						<>
							<AddressFields prefix="address" value={address} onChange={setAddress} errors={errors} />
							<label className="mt-4 flex items-center gap-2 text-sm text-foreground">
								<input
									type="checkbox"
									checked={billingToo}
									onChange={(event) => setBillingToo(event.target.checked)}
									className="h-4 w-4 accent-primary"
								/>
								Utiliser aussi comme adresse de facturation
							</label>
						</>
					) : null}
				</CardSection>
			</fieldset>
			<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
				{message ? (
					<p
						role="alert"
						className="mb-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
					>
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
						{message}
					</p>
				) : null}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
					<p className="flex items-start gap-1.5 text-xs text-muted-foreground sm:mr-auto">
						<Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						Aucun e-mail n&apos;est envoyé. Pour se connecter, le client choisira « Mot de passe oublié » sur
						la boutique.
					</p>
					<Link href="/clients" className={studioButtonClassName({ variant: "outline-solid" })}>
						Annuler
					</Link>
					<Button type="submit" disabled={pending}>
						{pending ? "Création…" : "Créer le client"}
					</Button>
				</div>
			</div>
		</form>
	);
}
