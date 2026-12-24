/** Outcome of a read-only Studio service. Failures are explicit — never a silent zero. */
export type ServiceResult<T> =
	| { status: "ok"; data: T }
	| { status: "forbidden" }
	| { status: "unavailable"; message: string };

export const unavailable = (message: string) => ({ status: "unavailable" as const, message });

export const MESSAGES = {
	saleor: "Le service est momentanément indisponible. Réessayez dans un instant.",
	forbidden: "Votre compte n'a pas accès à cette donnée.",
	tooLarge:
		"Trop de données pour un calcul fiable sur cette page. Le module dédié permettra de consulter le détail.",
	tooLargeList:
		"Trop de commandes à examiner pour ce filtre (plus de 2 000). Ajoutez une période (Du / Au) pour affiner.",
	noChannel: "Le canal de la boutique configuré pour le Studio est introuvable.",
} as const;
