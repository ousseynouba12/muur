/** Same-origin path to return to after sign-in; anything else falls back to "/". */
export function safeNextPath(value: unknown): string {
	if (typeof value !== "string" || value.length === 0 || value.length > 512) return "/";
	if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
	if (/[\u0000-\u001f\\]/.test(value)) return "/";
	if (value === "/connexion" || value.startsWith("/connexion?") || value.startsWith("/connexion/"))
		return "/";
	return value;
}
