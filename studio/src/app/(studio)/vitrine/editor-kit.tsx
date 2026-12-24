"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
	AlertCircle,
	CheckCircle2,
	Clock,
	ImageUp,
	Loader2,
	Monitor,
	RefreshCw,
	Smartphone,
} from "lucide-react";
import { Button } from "@studio/ui/button";
import { useToast } from "@studio/ui/toast";
import { cn } from "@/lib/utils";
import { VITRINE_IMAGE, type VitrineImageLayout } from "@studio/lib/vitrine/rules";
import { checkRefreshAction, retryRefreshAction, uploadVitrineImageAction } from "./actions";

export const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

type SaveResult =
	| { ok: true; message: string; revision: string | null; rev?: string; fingerprint?: string }
	| {
			ok: false;
			message: string;
			fieldErrors?: Record<string, string>;
			stale?: boolean;
			needsConfirmation?: boolean;
			whatsappChange?: { before: string; after: string; token: string };
	  };

export type RefreshState = "idle" | "checking" | "current" | "late" | "unknown";

const LEAVE_MESSAGE =
	"Vous avez des modifications non enregistrées. Quitter cette page sans les enregistrer ?";

/**
 * Editor state shared by every « Ma vitrine » section: the draft stays local until « Enregistrer »;
 * leaving with unsaved changes asks first; one submission at a time (same request id on retry);
 * after a save, the storefront refresh is checked and reported separately.
 */
export function useVitrineEditor<T>(initial: T, token: string) {
	const router = useRouter();
	const toast = useToast();
	const [draft, setDraft] = useState<T>(initial);
	const [saved, setSaved] = useState<T>(initial);
	const [version, setVersion] = useState(token);
	const [pending, setPending] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [message, setMessage] = useState<{ text: string; stale?: boolean } | null>(null);
	const [refresh, setRefresh] = useState<RefreshState>("idle");
	const inFlight = useRef(false);
	const requestId = useRef(newRequestId());
	const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

	// Warn before closing or reloading the tab, and before following a link inside Studio.
	useEffect(() => {
		if (!dirty) return;
		const beforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		const click = (event: MouseEvent) => {
			const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]");
			if (!anchor || (anchor as HTMLAnchorElement).target === "_blank" || event.defaultPrevented) return;
			if (!window.confirm(LEAVE_MESSAGE)) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		window.addEventListener("beforeunload", beforeUnload);
		document.addEventListener("click", click, true);
		return () => {
			window.removeEventListener("beforeunload", beforeUnload);
			document.removeEventListener("click", click, true);
		};
	}, [dirty]);

	const watchRefresh = useCallback(async (revision: string | null) => {
		if (!revision) return setRefresh("idle");
		setRefresh("checking");
		for (let attempt = 0; attempt < 10; attempt++) {
			await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 800 : 1500));
			const status = await checkRefreshAction(revision).catch(() => "unreachable" as const);
			if (status === "current") {
				// The storefront re-renders its main pages right after the refresh; give it that moment.
				await new Promise((resolve) => setTimeout(resolve, 1500));
				return setRefresh("current");
			}
			if (status === "unknown") return setRefresh("unknown");
		}
		setRefresh("late");
	}, []);

	async function save(
		call: (input: { value: T; requestId: string; token: string }) => Promise<SaveResult>,
		value: T = draft,
	) {
		if (inFlight.current) return null;
		inFlight.current = true;
		setPending(true);
		setMessage(null);
		try {
			const result = await call({ value, requestId: requestId.current, token: version });
			if (!result.ok) {
				setErrors(result.fieldErrors ?? {});
				if (!result.needsConfirmation) setMessage({ text: result.message, stale: result.stale });
				// A refused request can be corrected and sent again under a new id.
				requestId.current = newRequestId();
				return result;
			}
			setErrors({});
			setSaved(value);
			setVersion(result.rev ?? result.fingerprint ?? version);
			requestId.current = newRequestId();
			toast(result.message, "success");
			router.refresh();
			void watchRefresh(result.revision);
			return result;
		} catch {
			setMessage({
				text: "La connexion a été interrompue. Rechargez la page pour vérifier ce qui est enregistré.",
			});
			return null;
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	async function retryRefresh() {
		setRefresh("checking");
		const result = await retryRefreshAction().catch(() => null);
		if (!result?.ok) {
			setRefresh("late");
			setMessage({
				text: result?.message ?? "La boutique n'a pas pu être actualisée. Réessayez dans un instant.",
			});
			return;
		}
		void watchRefresh(result.revision);
	}

	return {
		draft,
		setDraft,
		saved,
		dirty,
		version,
		setVersion,
		setSaved,
		pending,
		errors,
		message,
		refresh,
		save,
		retryRefresh,
		/** Show a refusal computed outside `save` (e.g. a validation before a confirmation). */
		fail: (result: { message: string; fieldErrors?: Record<string, string>; stale?: boolean }) => {
			setErrors(result.fieldErrors ?? {});
			setMessage({ text: result.message, stale: result.stale });
		},
		reset: () => {
			setDraft(saved);
			setErrors({});
			setMessage(null);
		},
	};
}

/** Sticky bottom bar: state of the draft, save outcome, storefront refresh outcome, actions. */
export function SaveBar({
	editor,
	onSave,
	canEdit,
	saveLabel = "Enregistrer",
	extra,
}: {
	editor: Pick<
		ReturnType<typeof useVitrineEditor>,
		"dirty" | "pending" | "message" | "refresh" | "retryRefresh" | "reset"
	>;
	onSave: () => void;
	canEdit: boolean;
	saveLabel?: string;
	extra?: ReactNode;
}) {
	const { dirty, pending, message, refresh } = editor;
	return (
		<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 mt-6 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
			{message ? (
				<p
					role="alert"
					className="mb-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
				>
					<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					<span>
						{message.text}
						{message.stale ? (
							<>
								{" "}
								<button
									type="button"
									className="font-medium underline"
									onClick={() => window.location.reload()}
								>
									Recharger
								</button>
							</>
						) : null}
					</span>
				</p>
			) : null}
			<div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
				<div className="text-sm sm:mr-auto" aria-live="polite">
					{dirty ? (
						<span className="flex items-center gap-1.5 text-muted-foreground">
							<span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />
							Modifications non enregistrées — l&apos;aperçu n&apos;est pas publié.
						</span>
					) : refresh === "checking" ? (
						<span className="flex items-center gap-1.5 text-muted-foreground">
							<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
							Enregistré · mise à jour de la boutique…
						</span>
					) : refresh === "current" ? (
						<span className="flex items-center gap-1.5 text-success">
							<CheckCircle2 className="h-4 w-4" aria-hidden="true" />
							Enregistré · visible sur la boutique
						</span>
					) : refresh === "late" ? (
						<span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground">
							<Clock className="h-4 w-4 text-warning" aria-hidden="true" />
							Enregistré, mais la boutique n&apos;affiche pas encore ce changement.
							<button
								type="button"
								onClick={editor.retryRefresh}
								className="inline-flex items-center gap-1 font-medium text-hibiscus underline-offset-2 hover:underline"
							>
								<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
								Actualiser la boutique
							</button>
						</span>
					) : refresh === "unknown" ? (
						<span className="text-muted-foreground">Enregistré.</span>
					) : null}
				</div>
				{extra}
				{canEdit ? (
					<>
						<Button type="button" variant="outline-solid" disabled={!dirty || pending} onClick={editor.reset}>
							Annuler les modifications
						</Button>
						<Button type="button" disabled={!dirty || pending} onClick={onSave}>
							{pending ? "Enregistrement…" : saveLabel}
						</Button>
					</>
				) : null}
			</div>
		</div>
	);
}

/** Read-only notice for staff who can see a section but not change it. */
export function ReadOnlyNotice({ children }: { children: ReactNode }) {
	return (
		<p className="mb-4 flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
			<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
			{children}
		</p>
	);
}

/** Desktop / mobile switch for previews. */
export function DeviceSwitch({
	value,
	onChange,
}: {
	value: "desktop" | "mobile";
	onChange: (next: "desktop" | "mobile") => void;
}) {
	return (
		<div
			role="radiogroup"
			aria-label="Format de l'aperçu"
			className="inline-flex rounded-md border border-border p-0.5"
		>
			{(
				[
					["desktop", "Ordinateur", Monitor],
					["mobile", "Mobile", Smartphone],
				] as const
			).map(([key, label, Icon]) => (
				<button
					key={key}
					type="button"
					role="radio"
					aria-checked={value === key}
					onClick={() => onChange(key)}
					className={cn(
						"inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
						value === key
							? "bg-primary text-primary-foreground"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<Icon className="h-3.5 w-3.5" aria-hidden="true" />
					{label}
				</button>
			))}
		</div>
	);
}

/**
 * Renders a fixed-width storefront mock-up scaled down to the available width, so the preview
 * keeps the shop's real proportions on any screen.
 */
export function ScaledFrame({
	width: frameWidth,
	children,
	label,
}: {
	width: number;
	children: ReactNode;
	label: string;
}) {
	const outer = useRef<HTMLDivElement>(null);
	const inner = useRef<HTMLDivElement>(null);
	const [scale, setScale] = useState(1);
	const [height, setHeight] = useState<number | undefined>(undefined);
	useEffect(() => {
		// Width comes from the container, height from the mock-up: update only on real changes so
		// the frame never feeds back into its own size (no layout jitter, e.g. scrollbar toggling).
		let lastWidth = -1;
		let lastHeight = -1;
		const update = () => {
			if (!outer.current || !inner.current) return;
			const width = Math.round(outer.current.clientWidth);
			const naturalHeight = Math.round(inner.current.offsetHeight);
			if (width === lastWidth && naturalHeight === lastHeight) return;
			lastWidth = width;
			lastHeight = naturalHeight;
			const next = Math.min(1, width / frameWidth);
			setScale(next);
			setHeight(Math.round(naturalHeight * next));
		};
		update();
		const observer = new ResizeObserver(() => requestAnimationFrame(update));
		if (outer.current) observer.observe(outer.current);
		if (inner.current) observer.observe(inner.current);
		return () => observer.disconnect();
	}, [frameWidth]);
	return (
		<div
			ref={outer}
			className="w-full overflow-hidden [contain:layout]"
			style={{ height }}
			role="img"
			aria-label={label}
		>
			<div
				ref={inner}
				aria-hidden="true"
				className="origin-top-left bg-background"
				style={{ width: frameWidth, transform: `scale(${scale})` }}
			>
				{children}
			</div>
		</div>
	);
}

export type PickedImage = { url: string; token?: string; alt: string };

/**
 * Choose a photograph: checked on the server (format, weight, size, metadata removed) and stored in
 * Saleor's file storage. It only appears on the shop once the section is saved.
 */
export function ImagePicker({
	label,
	layout,
	removeLabel = "Revenir au visuel par défaut",
	value,
	onChange,
	disabled,
	error,
}: {
	label: string;
	/** Which minimum size applies (`VITRINE_IMAGE.layouts`). */
	layout: VitrineImageLayout;
	removeLabel?: string;
	value: PickedImage | null;
	onChange: (next: { url: string; token: string } | null) => void;
	disabled?: boolean;
	error?: string;
}) {
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	async function pick(file: File | undefined) {
		if (!file) return;
		setProblem(null);
		if (file.size > 5 * 1024 * 1024) return setProblem("Image trop lourde (5 Mo au maximum).");
		setBusy(true);
		try {
			const data = new FormData();
			data.set("file", file);
			data.set("layout", layout);
			const result = await uploadVitrineImageAction(data);
			if (!result.ok) return setProblem(result.message);
			onChange({ url: result.url, token: result.token });
		} catch {
			setProblem("L'image n'a pas pu être envoyée. Réessayez.");
		} finally {
			setBusy(false);
			if (input.current) input.current.value = "";
		}
	}
	return (
		<div className="space-y-2">
			<span className="text-sm font-medium text-foreground">{label}</span>
			<div className="flex flex-wrap items-center gap-2">
				<input
					ref={input}
					type="file"
					accept="image/jpeg,image/png,image/webp"
					className="sr-only"
					id={`${label}-file`}
					aria-label={value ? "Remplacer l'image" : "Choisir une image"}
					disabled={disabled || busy}
					onChange={(event) => void pick(event.target.files?.[0])}
				/>
				<Button
					type="button"
					variant="outline-solid"
					size="sm"
					disabled={disabled || busy}
					onClick={() => input.current?.click()}
				>
					{busy ? (
						<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
					) : (
						<ImageUp className="h-4 w-4" aria-hidden="true" />
					)}
					{busy ? "Envoi…" : value ? "Remplacer l'image" : "Choisir une image"}
				</Button>
				{value ? (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={disabled || busy}
						onClick={() => onChange(null)}
					>
						{removeLabel}
					</Button>
				) : null}
			</div>
			<p className="text-xs text-muted-foreground">
				JPEG, PNG ou WebP · 5 Mo au maximum · au moins {VITRINE_IMAGE.layouts[layout].minWidth} ×{" "}
				{VITRINE_IMAGE.layouts[layout].minHeight} px. Les informations cachées de la photo (lieu, appareil)
				sont retirées.
			</p>
			{problem || error ? (
				<p role="alert" className="text-sm text-destructive">
					{problem ?? error}
				</p>
			) : null}
		</div>
	);
}

/** Character counter shown under limited fields. */
export function Counter({ value, max }: { value: string; max: number }) {
	const over = value.length > max;
	return (
		<span className={cn("text-xs tabular-nums", over ? "text-destructive" : "text-muted-foreground")}>
			{value.length} / {max}
		</span>
	);
}
