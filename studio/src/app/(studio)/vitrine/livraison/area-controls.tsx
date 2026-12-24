"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import { Button, studioButtonClassName } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { deleteAreaAction, moveAreaAction, setAreaActiveAction } from "./actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function useRunner() {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	async function run(action: () => Promise<{ ok: boolean; message: string }>) {
		setPending(true);
		try {
			const result = await action();
			toast(result.message, result.ok ? "success" : "error");
			router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setPending(false);
		}
	}
	return { run, pending };
}

/** Edit, offer / withdraw, reorder and delete one area (server re-checks everything). */
export function AreaControls({
	id,
	name,
	active,
	rev,
	canEdit,
	first,
	last,
	blocked,
}: {
	id: string;
	name: string;
	active: boolean;
	rev: string;
	canEdit: boolean;
	first: boolean;
	last: boolean;
	/** Cannot be offered as is (e.g. method deleted outside Studio). */
	blocked: boolean;
}) {
	const { run, pending } = useRunner();
	if (!canEdit) return null;
	const move = (direction: "up" | "down") =>
		run(() => moveAreaAction({ id, direction, rev, requestId: newRequestId() }));
	return (
		<div className="flex flex-wrap items-center gap-2">
			<Link
				href={`/vitrine/livraison/${encodeURIComponent(id)}`}
				className={studioButtonClassName({ variant: "outline-solid", size: "sm" })}
			>
				<Pencil className="h-4 w-4" aria-hidden="true" />
				Modifier
			</Link>
			{active ? (
				<ConfirmDialog
					trigger={
						<Button size="sm" variant="outline-solid" disabled={pending}>
							<PowerOff className="h-4 w-4" aria-hidden="true" />
							Désactiver
						</Button>
					}
					title={`Désactiver « ${name} » ?`}
					description="Cette zone ne sera plus proposée à la caisse. Les commandes déjà passées gardent leurs frais de livraison. Vous pourrez la réactiver avec les mêmes tarifs."
					confirmLabel="Désactiver"
					onConfirm={() =>
						run(() => setAreaActiveAction({ id, active: false, rev, requestId: newRequestId() }))
					}
				/>
			) : (
				<Button
					size="sm"
					variant="outline-solid"
					disabled={pending || blocked}
					onClick={() => run(() => setAreaActiveAction({ id, active: true, rev, requestId: newRequestId() }))}
				>
					<Power className="h-4 w-4" aria-hidden="true" />
					Activer
				</Button>
			)}
			<Button
				size="sm"
				variant="ghost"
				disabled={pending || first}
				onClick={() => move("up")}
				aria-label={`Monter « ${name} »`}
			>
				<ArrowUp className="h-4 w-4" aria-hidden="true" />
			</Button>
			<Button
				size="sm"
				variant="ghost"
				disabled={pending || last}
				onClick={() => move("down")}
				aria-label={`Descendre « ${name} »`}
			>
				<ArrowDown className="h-4 w-4" aria-hidden="true" />
			</Button>
			{active ? null : (
				<ConfirmDialog
					trigger={
						<Button
							size="sm"
							variant="ghost"
							className="text-destructive hover:text-destructive"
							disabled={pending}
							aria-label={`Supprimer « ${name} »`}
						>
							<Trash2 className="h-4 w-4" aria-hidden="true" />
						</Button>
					}
					title={`Supprimer « ${name} » ?`}
					description="La zone et ses tarifs sont supprimés. Les commandes déjà passées gardent le nom et les frais de cette livraison. Cette action ne peut pas être annulée."
					confirmLabel="Supprimer la zone"
					destructive
					onConfirm={() => run(() => deleteAreaAction({ id, rev, requestId: newRequestId() }))}
				/>
			)}
		</div>
	);
}
