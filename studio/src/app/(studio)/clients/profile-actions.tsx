"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Pencil, Star, Trash2, UserCheck, UserX } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import {
	addCustomerNoteAction,
	deleteAddressAction,
	removeCustomerNoteAction,
	saveAddressAction,
	setCustomerActiveAction,
	setDefaultAddressAction,
	updateCustomerAction,
} from "./actions";
import { AddressFields, EMPTY_ADDRESS, type AddressDraft } from "./address-fields";

const newId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

/** « Modifier »: first name, last name and contact phone. The e-mail is read-only. */
export function EditCustomerDialog({
	number,
	initial,
}: {
	number: number;
	initial: { firstName: string; lastName: string; email: string; phone: string };
}) {
	const [value, setValue] = useState(initial);
	return (
		<FormDialog
			trigger={
				<Button type="button" size="sm" variant="outline-solid">
					<Pencil className="h-4 w-4" aria-hidden="true" />
					Modifier
				</Button>
			}
			title="Modifier le client"
			submitLabel="Enregistrer"
			onOpen={() => setValue(initial)}
			onSubmit={() => updateCustomerAction(String(number), value)}
		>
			{({ errors }) => (
				<>
					<FormField id="edit-firstName" label="Prénom" required error={errors.firstName}>
						<Input
							value={value.firstName}
							onChange={(event) => setValue({ ...value, firstName: event.target.value })}
							className="h-10"
							maxLength={150}
						/>
					</FormField>
					<FormField id="edit-lastName" label="Nom" required error={errors.lastName}>
						<Input
							value={value.lastName}
							onChange={(event) => setValue({ ...value, lastName: event.target.value })}
							className="h-10"
							maxLength={150}
						/>
					</FormField>
					<div className="space-y-1.5">
						<p className="text-sm font-medium text-foreground">Adresse e-mail</p>
						<p className="flex h-10 items-center rounded-md border border-border bg-accent/30 px-3 text-sm text-foreground [overflow-wrap:anywhere]">
							{value.email}
						</p>
						<p className="text-xs text-muted-foreground">
							Non modifiable ici : la boutique rattacherait aussitôt à ce compte toutes les commandes passées
							sans compte avec la nouvelle adresse, sans vérification. Le client peut la changer depuis son
							compte, avec un e-mail de confirmation.
						</p>
					</div>
					<FormField
						id="edit-phone"
						label="Téléphone"
						hint="Laisser vide pour retirer le numéro."
						error={errors.phone}
					>
						<Input
							inputMode="tel"
							value={value.phone}
							onChange={(event) => setValue({ ...value, phone: event.target.value })}
							className="h-10"
							maxLength={40}
						/>
					</FormField>
				</>
			)}
		</FormDialog>
	);
}

/** Deactivate / reactivate (owner only, re-checked on the server). Nothing is deleted. */
export function AccountStatusButton({
	number,
	active,
	name,
}: {
	number: number;
	active: boolean;
	name: string;
}) {
	const router = useRouter();
	const toast = useToast();
	return active ? (
		<ConfirmDialog
			trigger={
				<Button type="button" size="sm" variant="outline-solid" className="text-destructive">
					<UserX className="h-4 w-4" aria-hidden="true" />
					Désactiver le compte
				</Button>
			}
			title="Désactiver ce compte client ?"
			description={
				<span className="block space-y-2">
					<span className="block">
						« {name} » ne pourra plus se connecter à la boutique. Ses commandes, règlements et remboursements
						sont conservés, et le compte peut être réactivé à tout moment.
					</span>
					<span className="block">
						Ce n&apos;est pas une suppression : ses données personnelles restent enregistrées, ainsi que dans
						ses commandes. Une demande d&apos;effacement de données personnelles se traite à part.
					</span>
				</span>
			}
			confirmLabel="Désactiver le compte"
			destructive
			onConfirm={async () => {
				const result = await setCustomerActiveAction(String(number), false);
				toast(result.message, result.ok ? "success" : "error");
				router.refresh();
			}}
		/>
	) : (
		<ConfirmDialog
			trigger={
				<Button type="button" size="sm" variant="outline-solid">
					<UserCheck className="h-4 w-4" aria-hidden="true" />
					Réactiver le compte
				</Button>
			}
			title="Réactiver ce compte client ?"
			description={`« ${name} » pourra de nouveau se connecter à la boutique.`}
			confirmLabel="Réactiver le compte"
			onConfirm={async () => {
				const result = await setCustomerActiveAction(String(number), true);
				toast(result.message, result.ok ? "success" : "error");
				router.refresh();
			}}
		/>
	);
}

/** Add or edit a saved address (orders keep their own copy). */
export function AddressDialog({
	number,
	address,
	defaults,
}: {
	number: number;
	address?: AddressDraft & { id: string };
	defaults?: { shipping: boolean; billing: boolean };
}) {
	const [value, setValue] = useState<AddressDraft>(address ?? EMPTY_ADDRESS);
	const [shipping, setShipping] = useState(defaults?.shipping ?? false);
	const [billing, setBilling] = useState(defaults?.billing ?? false);
	return (
		<FormDialog
			trigger={
				address ? (
					<Button type="button" size="sm" variant="ghost" aria-label="Modifier cette adresse">
						<Pencil className="h-4 w-4" aria-hidden="true" />
						Modifier
					</Button>
				) : (
					<Button type="button" size="sm" variant="outline-solid">
						<MapPin className="h-4 w-4" aria-hidden="true" />
						Ajouter une adresse
					</Button>
				)
			}
			title={address ? "Modifier l'adresse" : "Nouvelle adresse"}
			description={address ? "Les commandes déjà passées gardent leur propre adresse." : undefined}
			wide
			submitLabel="Enregistrer l'adresse"
			onOpen={() => {
				setValue(address ?? EMPTY_ADDRESS);
				setShipping(defaults?.shipping ?? false);
				setBilling(defaults?.billing ?? false);
			}}
			onSubmit={() =>
				saveAddressAction(String(number), address?.id ?? null, value, {
					shipping: shipping && !defaults?.shipping,
					billing: billing && !defaults?.billing,
				})
			}
		>
			{({ errors }) => (
				<>
					<AddressFields prefix="dialog" value={value} onChange={setValue} errors={errors} />
					<div className="space-y-2">
						<label className="flex items-center gap-2 text-sm text-foreground">
							<input
								type="checkbox"
								checked={shipping}
								disabled={defaults?.shipping}
								onChange={(event) => setShipping(event.target.checked)}
								className="h-4 w-4 accent-primary"
							/>
							Adresse de livraison par défaut
						</label>
						<label className="flex items-center gap-2 text-sm text-foreground">
							<input
								type="checkbox"
								checked={billing}
								disabled={defaults?.billing}
								onChange={(event) => setBilling(event.target.checked)}
								className="h-4 w-4 accent-primary"
							/>
							Adresse de facturation par défaut
						</label>
					</div>
				</>
			)}
		</FormDialog>
	);
}

export function AddressRowActions({
	number,
	addressId,
	defaultShipping,
	defaultBilling,
}: {
	number: number;
	addressId: string;
	defaultShipping: boolean;
	defaultBilling: boolean;
}) {
	const router = useRouter();
	const toast = useToast();
	const [busy, setBusy] = useState(false);
	async function run(task: () => Promise<{ ok: boolean; message: string }>) {
		if (busy) return;
		setBusy(true);
		try {
			const result = await task();
			toast(result.message, result.ok ? "success" : "error");
			router.refresh();
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			{!defaultShipping ? (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					disabled={busy}
					onClick={() => run(() => setDefaultAddressAction(String(number), addressId, "SHIPPING"))}
				>
					<Star className="h-4 w-4" aria-hidden="true" />
					Livraison par défaut
				</Button>
			) : null}
			{!defaultBilling ? (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					disabled={busy}
					onClick={() => run(() => setDefaultAddressAction(String(number), addressId, "BILLING"))}
				>
					<Star className="h-4 w-4" aria-hidden="true" />
					Facturation par défaut
				</Button>
			) : null}
			<ConfirmDialog
				trigger={
					<Button
						type="button"
						size="sm"
						variant="ghost"
						disabled={busy}
						aria-label="Supprimer cette adresse"
					>
						<Trash2 className="h-4 w-4" aria-hidden="true" />
					</Button>
				}
				title="Supprimer cette adresse de la fiche ?"
				description="Elle ne sera plus proposée. Les commandes déjà passées gardent leur propre adresse."
				confirmLabel="Supprimer l'adresse"
				destructive
				onConfirm={() => run(() => deleteAddressAction(String(number), addressId))}
			/>
		</>
	);
}

/** Internal notes (staff only). */
export function NoteComposer({ number }: { number: number }) {
	const router = useRouter();
	const toast = useToast();
	const [text, setText] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const requestId = useRef(newId());
	return (
		<form
			className="space-y-2"
			onSubmit={async (event) => {
				event.preventDefault();
				if (pending) return;
				setPending(true);
				try {
					const result = await addCustomerNoteAction(String(number), text, requestId.current);
					if (result.ok) {
						requestId.current = newId();
						setText("");
						setError(null);
						toast(result.message, "success");
						router.refresh();
					} else setError(result.message);
				} catch {
					setError("La connexion a été interrompue. Rechargez la page pour vérifier.");
				} finally {
					setPending(false);
				}
			}}
		>
			<label htmlFor="note" className="sr-only">
				Nouvelle note interne
			</label>
			<textarea
				id="note"
				value={text}
				maxLength={1000}
				onChange={(event) => setText(event.target.value)}
				placeholder="Préférences, informations utiles à l'équipe…"
				className="bg-surface flex min-h-20 w-full rounded-md border border-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				aria-invalid={error ? true : undefined}
			/>
			{error ? (
				<p role="alert" className="text-xs text-destructive">
					{error}
				</p>
			) : null}
			<div className="flex items-center justify-between gap-2">
				<p className="text-xs text-muted-foreground">
					Visible uniquement par l&apos;équipe, jamais par le client.
				</p>
				<Button type="submit" size="sm" disabled={pending || !text.trim()}>
					{pending ? "Ajout…" : "Ajouter la note"}
				</Button>
			</div>
		</form>
	);
}

export function NoteDelete({ number, noteId }: { number: number; noteId: string }) {
	const router = useRouter();
	const toast = useToast();
	return (
		<ConfirmDialog
			trigger={
				<Button type="button" size="sm" variant="ghost" aria-label="Supprimer la note">
					<Trash2 className="h-4 w-4" aria-hidden="true" />
				</Button>
			}
			title="Supprimer cette note ?"
			description="La note sera supprimée définitivement."
			confirmLabel="Supprimer la note"
			destructive
			onConfirm={async () => {
				const result = await removeCustomerNoteAction(String(number), noteId);
				toast(result.message, result.ok ? "success" : "error");
				router.refresh();
			}}
		/>
	);
}
