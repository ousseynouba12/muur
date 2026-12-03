import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { getRootHtmlFontProps } from "@/lib/fonts";
import "./globals.css";

export const metadata: Metadata = {
	title: { default: "Studio — MURIDEEN", template: "%s · Studio MURIDEEN" },
	description: "Espace de gestion de la boutique MURIDEEN.",
	robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
	const html = getRootHtmlFontProps("fr");
	return (
		<html {...html}>
			<body className="min-h-dvh bg-background font-sans text-foreground">{children}</body>
		</html>
	);
}
