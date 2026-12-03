"use client";

import { useEffect } from "react";
import { Button } from "@studio/ui/button";
import { ErrorState } from "@studio/ui/error-state";

export default function StudioError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	useEffect(() => {
		console.error("[studio] page error", error.digest ?? "");
	}, [error]);
	return (
		<ErrorState
			action={
				<Button type="button" variant="outline-solid" size="sm" onClick={reset}>
					Réessayer
				</Button>
			}
		/>
	);
}
