import { vi } from "vitest";

// `server-only` throws outside React Server Components; tests exercise server modules directly.
vi.mock("server-only", () => ({}));
