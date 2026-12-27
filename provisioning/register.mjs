// Loads Studio's own TypeScript modules (delivery, « Ma vitrine ») outside Next.js, so the
// provisioning reuses the validated business rules instead of duplicating them. Node strips the
// TypeScript types natively; these hooks resolve Studio's path aliases (@studio/*, @/*),
// extension-less relative imports, and turn "server-only" into an empty module.
import { registerHooks } from "node:module";
import { resolve } from "./resolve-hooks.mjs";
registerHooks({ resolve });
