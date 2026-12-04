"use client";

import type { MouseEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";

/**
 * Table row that opens `href` when clicked anywhere on it. The row's first cell still holds a
 * real link (keyboard, screen readers, "open in new tab"); this only widens the mouse target.
 * Deliberately no stretched pseudo-element: `position: relative` on <tr> is not honoured
 * everywhere, and an escaped overlay would cover the filters above the table.
 */
export function ClickableRow({
	href,
	className,
	children,
}: {
	href: string;
	className?: string;
	children: ReactNode;
}) {
	const router = useRouter();
	function open(event: MouseEvent<HTMLTableRowElement>) {
		if (event.defaultPrevented || event.button !== 0) return;
		const target = event.target as HTMLElement;
		if (target.closest("a, button, input, select, textarea, label, summary")) return;
		if (window.getSelection()?.toString()) return; // the merchant is selecting text
		if (event.metaKey || event.ctrlKey) {
			window.open(href, "_blank", "noopener");
			return;
		}
		router.push(href);
	}
	return (
		<tr className={className} onClick={open} onMouseEnter={() => router.prefetch(href)}>
			{children}
		</tr>
	);
}
