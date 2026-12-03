"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastTone = "success" | "error" | "info";
type Toast = { id: number; tone: ToastTone; message: string };

const ToastContext = createContext<((message: string, tone?: ToastTone) => void) | null>(null);

const ICONS = { success: CircleCheck, error: CircleAlert, info: Info } as const;
const DISMISS_MS = 6000;

/**
 * Toast notifications. Announced politely to screen readers (errors assertively), kept
 * visible for 6 s, dismissible, and stacked bottom-right (above the mobile bar).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
	const [toasts, setToasts] = useState<Toast[]>([]);
	const next = useRef(1);

	const dismiss = useCallback(
		(id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)),
		[],
	);
	const notify = useCallback(
		(message: string, tone: ToastTone = "info") => {
			const id = next.current++;
			setToasts((current) => [...current.slice(-2), { id, tone, message }]);
			window.setTimeout(() => dismiss(id), DISMISS_MS);
		},
		[dismiss],
	);
	const value = useMemo(() => notify, [notify]);

	return (
		<ToastContext.Provider value={value}>
			{children}
			<div className="pointer-events-none fixed inset-x-4 bottom-24 z-50 flex flex-col items-end gap-2 lg:bottom-6 lg:left-auto lg:right-6">
				{toasts.map((toast) => {
					const Icon = ICONS[toast.tone];
					return (
						<div
							key={toast.id}
							role={toast.tone === "error" ? "alert" : "status"}
							className={cn(
								"pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border bg-card p-3 text-sm text-foreground shadow-md",
								toast.tone === "error" ? "border-destructive/30" : "border-border",
							)}
						>
							<Icon
								className={cn(
									"mt-0.5 h-4 w-4 shrink-0",
									toast.tone === "success" && "text-success",
									toast.tone === "error" && "text-destructive",
									toast.tone === "info" && "text-hibiscus",
								)}
								aria-hidden="true"
							/>
							<p className="min-w-0 flex-1">{toast.message}</p>
							<button
								type="button"
								onClick={() => dismiss(toast.id)}
								className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							>
								<X className="h-4 w-4" aria-hidden="true" />
								<span className="sr-only">Fermer la notification</span>
							</button>
						</div>
					);
				})}
			</div>
		</ToastContext.Provider>
	);
}

export function useToast() {
	const notify = useContext(ToastContext);
	if (!notify) throw new Error("useToast must be used inside <ToastProvider>.");
	return notify;
}
