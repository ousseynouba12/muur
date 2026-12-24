"use client";

import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";

export type AddressDraft = {
	firstName: string;
	lastName: string;
	companyName: string;
	streetAddress1: string;
	streetAddress2: string;
	city: string;
	postalCode: string;
	countryArea: string;
	country: string;
	phone: string;
};

export const EMPTY_ADDRESS: AddressDraft = {
	firstName: "",
	lastName: "",
	companyName: "",
	streetAddress1: "",
	streetAddress2: "",
	city: "",
	postalCode: "",
	countryArea: "",
	country: "SN",
	phone: "",
};

/** Countries offered (Saleor validates each address with the country's own rules). */
const COUNTRIES = [
	["SN", "Sénégal"],
	["CI", "Côte d'Ivoire"],
	["ML", "Mali"],
	["GN", "Guinée"],
	["GM", "Gambie"],
	["MR", "Mauritanie"],
	["MA", "Maroc"],
	["FR", "France"],
	["BE", "Belgique"],
	["CH", "Suisse"],
	["IT", "Italie"],
	["ES", "Espagne"],
	["GB", "Royaume-Uni"],
	["US", "États-Unis"],
	["CA", "Canada"],
] as const;

/** The fields of one address (controlled). Errors come from the server's checks and Saleor. */
export function AddressFields({
	prefix,
	value,
	onChange,
	errors = {},
}: {
	prefix: string;
	value: AddressDraft;
	onChange: (next: AddressDraft) => void;
	errors?: Record<string, string>;
}) {
	const set = (key: keyof AddressDraft) => (event: React.ChangeEvent<HTMLInputElement>) =>
		onChange({ ...value, [key]: event.target.value });
	const field = (
		key: keyof AddressDraft,
		label: string,
		options: { required?: boolean; hint?: string; auto?: string } = {},
	) => (
		<FormField
			id={`${prefix}-${key}`}
			label={label}
			required={options.required}
			hint={options.hint}
			error={errors[key]}
		>
			<Input
				value={value[key]}
				onChange={set(key)}
				autoComplete={options.auto ?? "off"}
				className="h-10"
				maxLength={256}
			/>
		</FormField>
	);
	return (
		<div className="grid gap-4 sm:grid-cols-2">
			{field("firstName", "Prénom", { required: true })}
			{field("lastName", "Nom", { required: true })}
			<div className="sm:col-span-2">
				{field("streetAddress1", "Adresse", { required: true, hint: "Rue, quartier, repère…" })}
			</div>
			<div className="sm:col-span-2">{field("streetAddress2", "Complément d'adresse")}</div>
			{field("city", "Ville", { required: true })}
			{field("postalCode", "Code postal", { hint: "Si le pays en utilise." })}
			<FormField id={`${prefix}-country`} label="Pays" required error={errors.country}>
				<SelectField
					label="Pays"
					value={value.country}
					onValueChange={(country) => onChange({ ...value, country })}
					options={COUNTRIES.map(([code, name]) => ({ value: code, label: name }))}
				/>
			</FormField>
			{field("phone", "Téléphone de l'adresse", { hint: "Par exemple 77 123 45 67." })}
			<div className="sm:col-span-2">{field("companyName", "Société")}</div>
		</div>
	);
}
