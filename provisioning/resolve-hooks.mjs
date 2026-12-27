import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "..");
const ALIASES = [
	["@studio/", join(ROOT, "studio/src/")],
	["@/", join(ROOT, "src/")],
];
const EMPTY = pathToFileURL(join(ROOT, "provisioning/lib/empty-module.mjs")).href;
const CANDIDATES = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.js"];

function findFile(base) {
	for (const suffix of CANDIDATES) {
		const file = base + suffix;
		if (existsSync(file) && statSync(file).isFile()) return file;
	}
	return null;
}

export function resolve(specifier, context, next) {
	if (specifier === "server-only") return { url: EMPTY, shortCircuit: true };
	for (const [prefix, target] of ALIASES) {
		if (specifier.startsWith(prefix)) {
			const file = findFile(target + specifier.slice(prefix.length));
			if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
		}
	}
	if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
		const base = resolvePath(dirname(fileURLToPath(context.parentURL)), specifier);
		const file = findFile(base);
		if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
	}
	return next(specifier, context);
}
