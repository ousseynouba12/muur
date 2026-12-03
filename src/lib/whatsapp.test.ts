import { describe, expect, it } from "vitest";
import { buildWhatsAppLink, normalizeWhatsAppNumber } from "./whatsapp";

describe("normalizeWhatsAppNumber", () => {
	it("accepts international formats", () => {
		expect(normalizeWhatsAppNumber("+221 77 123 45 67")).toBe("221771234567");
		expect(normalizeWhatsAppNumber("00221-77-123-45-67")).toBe("221771234567");
		expect(normalizeWhatsAppNumber("221771234567")).toBe("221771234567");
	});

	it("rejects missing or implausible numbers", () => {
		expect(normalizeWhatsAppNumber(null)).toBeNull();
		expect(normalizeWhatsAppNumber("")).toBeNull();
		expect(normalizeWhatsAppNumber("77 12")).toBeNull();
		expect(normalizeWhatsAppNumber("0771234567")).toBeNull();
		expect(normalizeWhatsAppNumber("+221 77 abc")).toBeNull();
	});
});

describe("buildWhatsAppLink", () => {
	it("encodes the prefilled message", () => {
		const link = buildWhatsAppLink(
			"+221771234567",
			"Bonjour MURIDEEN, commande #1042, d'un montant de 37 000 F CFA.",
		);
		expect(link).toBe(
			"https://wa.me/221771234567?text=Bonjour%20MURIDEEN%2C%20commande%20%231042%2C%20d'un%20montant%20de%2037%E2%80%AF000%C2%A0F%E2%80%AFCFA.",
		);
		expect(decodeURIComponent(new URL(link!).searchParams.get("text")!)).toContain("#1042");
	});

	it("returns null without a configured number", () => {
		expect(buildWhatsAppLink(null, "x")).toBeNull();
	});

	it("omits text when the message is empty", () => {
		expect(buildWhatsAppLink("221771234567", "  ")).toBe("https://wa.me/221771234567");
	});
});
