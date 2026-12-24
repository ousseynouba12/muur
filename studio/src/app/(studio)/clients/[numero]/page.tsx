import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	ChevronLeft,
	ChevronRight,
	Mail,
	MapPin,
	MessageCircle,
	NotebookPen,
	ShoppingBag,
	UserRound,
} from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import { paginate } from "@studio/lib/collections/rules";
import { formatPhone, fullName, whatsappLink } from "@studio/lib/customers/rules";
import { formatDate, formatDateTime, formatMoney, plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import {
	readCustomerProfile,
	type CustomerAddress,
	type CustomerOrder,
} from "@studio/lib/services/customers";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card, CardSection } from "@studio/ui/card";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { Initials } from "../initials";
import {
	AccountStatusButton,
	AddressDialog,
	AddressRowActions,
	EditCustomerDialog,
	NoteComposer,
	NoteDelete,
} from "../profile-actions";

export const metadata: Metadata = { title: "Client" };

const ORDERS_PER_PAGE = 10;
const linkClass =
	"inline-flex items-center gap-1.5 text-sm font-medium text-hibiscus hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Country names in French (Saleor returns them in English). */
const countryName = (code: string, fallback: string) => {
	try {
		return new Intl.DisplayNames(["fr"], { type: "region" }).of(code) ?? fallback;
	} catch {
		return fallback;
	}
};

function AddressBlock({ address }: { address: CustomerAddress }) {
	return (
		<address className="text-sm not-italic leading-relaxed text-foreground">
			{fullName(address)}
			{address.companyName ? (
				<>
					<br />
					{address.companyName}
				</>
			) : null}
			<br />
			{address.streetAddress1}
			{address.streetAddress2 ? (
				<>
					<br />
					{address.streetAddress2}
				</>
			) : null}
			<br />
			{[address.postalCode, address.city].filter(Boolean).join(" ")}
			{address.countryArea ? `, ${address.countryArea}` : ""}
			<br />
			{countryName(address.country.code, address.country.name)}
			{address.phone ? (
				<>
					<br />
					<span className="tabular-nums">
						{address.phone.startsWith("+") ? formatPhone(address.phone) : address.phone}
					</span>
				</>
			) : null}
		</address>
	);
}

export default async function CustomerPage({
	params,
	searchParams,
}: {
	params: Promise<{ numero: string }>;
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["customers.view"]);
	const crumbs = breadcrumbsFor("/clients");
	if (!allowed) {
		return (
			<>
				<PageHeader title="Client" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	}
	const number = parseCatalogueNumber((await params).numero);
	if (number === null) notFound();
	const result = await readCustomerProfile(session, number);
	if (result.status !== "ok") {
		return (
			<>
				<PageHeader title="Client" breadcrumbs={crumbs} />
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Client indisponible" description={result.message} />
				)}
			</>
		);
	}
	const customer = result.data;
	if (!customer) notFound();
	const name = fullName(customer) || customer.email;
	const access = customer.access;
	const pageRaw = Number((await searchParams).page);
	const orders = customer.orders
		? paginate(customer.orders, Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1, ORDERS_PER_PAGE)
		: null;
	const whatsapp = whatsappLink(customer.phone);

	const orderColumns: DataColumn<CustomerOrder>[] = [
		{
			key: "numero",
			header: "Commande",
			cell: (order) => <span className="font-medium">n° {order.number}</span>,
		},
		{
			key: "date",
			header: "Date",
			cell: (order) => <span className="whitespace-nowrap">{formatDateTime(order.created)}</span>,
		},
		...(access.money
			? [
					{
						key: "montant",
						header: "Montant",
						align: "right" as const,
						cell: (order: CustomerOrder) =>
							order.total ? (
								<span className="whitespace-nowrap tabular-nums">
									{formatMoney(order.total.amount, order.total.currency)}
								</span>
							) : (
								"—"
							),
					},
				]
			: []),
		{
			key: "paiement",
			header: "Paiement",
			cell: (order) =>
				order.payment ? <StatusBadge tone={order.payment.tone}>{order.payment.label}</StatusBadge> : "—",
		},
		{
			key: "preparation",
			header: "Préparation",
			cell: (order) =>
				order.fulfilment ? (
					<StatusBadge tone={order.fulfilment.tone}>{order.fulfilment.label}</StatusBadge>
				) : (
					"—"
				),
		},
	];

	return (
		<>
			<PageHeader
				title={name}
				breadcrumbs={[...crumbs, { label: name }]}
				actions={
					<>
						{access.edit ? (
							<EditCustomerDialog
								number={customer.number}
								initial={{
									firstName: customer.firstName,
									lastName: customer.lastName,
									email: customer.email,
									phone: customer.ownPhone ? formatPhone(customer.ownPhone) : "",
								}}
							/>
						) : null}
						{access.deactivate ? (
							<AccountStatusButton number={customer.number} active={customer.isActive} name={name} />
						) : null}
					</>
				}
			/>

			<Card className="mb-6 flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
				<Initials person={customer} large />
				<div className="min-w-0 flex-1">
					<p className="text-sm text-muted-foreground">Client depuis le {formatDate(customer.dateJoined)}</p>
					<div className="mt-1 flex flex-wrap gap-1.5">
						{customer.isActive ? (
							<StatusBadge tone="success">Compte actif</StatusBadge>
						) : (
							<StatusBadge tone="neutral">Compte désactivé</StatusBadge>
						)}
						{!customer.isConfirmed ? (
							<StatusBadge tone="pending">Mot de passe pas encore créé</StatusBadge>
						) : null}
					</div>
				</div>
				{customer.stats ? (
					<dl className="grid grid-cols-3 gap-4 text-sm sm:min-w-[24rem]">
						<div>
							<dt className="text-xs text-muted-foreground">Commandes</dt>
							<dd className="mt-1 font-semibold tabular-nums text-foreground">{customer.stats.orders}</dd>
						</div>
						<div>
							<dt className="text-xs text-muted-foreground">Total dépensé</dt>
							<dd className="mt-1 font-semibold tabular-nums text-foreground">
								{customer.stats.spent !== undefined ? (
									formatMoney(customer.stats.spent, customer.currency)
								) : (
									<span className="text-xs font-normal text-muted-foreground">Non autorisé</span>
								)}
							</dd>
						</div>
						<div>
							<dt className="text-xs text-muted-foreground">Dernière commande</dt>
							<dd className="mt-1 font-semibold text-foreground">
								{customer.stats.lastOrderAt ? formatDate(customer.stats.lastOrderAt) : "Aucune"}
							</dd>
						</div>
					</dl>
				) : null}
			</Card>

			<div className="grid gap-6 lg:grid-cols-2">
				<CardSection icon={UserRound} title="Coordonnées">
					<dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
						<dt className="text-muted-foreground">Prénom</dt>
						<dd className="text-foreground [overflow-wrap:anywhere]">{customer.firstName || "—"}</dd>
						<dt className="text-muted-foreground">Nom</dt>
						<dd className="text-foreground [overflow-wrap:anywhere]">{customer.lastName || "—"}</dd>
						<dt className="text-muted-foreground">E-mail</dt>
						<dd className="text-foreground [overflow-wrap:anywhere]">{customer.email}</dd>
						<dt className="text-muted-foreground">Téléphone</dt>
						<dd className="text-foreground">
							{customer.phone ? (
								<>
									<span className="tabular-nums">{formatPhone(customer.phone)}</span>
									{customer.phoneFromAddress ? (
										<span className="block text-xs text-muted-foreground">
											celui de l&apos;adresse par défaut
										</span>
									) : null}
								</>
							) : (
								"—"
							)}
						</dd>
					</dl>
					<div className="mt-4 flex flex-wrap gap-4">
						<a href={`mailto:${customer.email}`} className={linkClass}>
							<Mail className="h-4 w-4" aria-hidden="true" />
							Écrire un e-mail
						</a>
						{whatsapp ? (
							<a href={whatsapp} target="_blank" rel="noopener noreferrer" className={linkClass}>
								<MessageCircle className="h-4 w-4" aria-hidden="true" />
								Écrire sur WhatsApp
							</a>
						) : null}
					</div>
					{!customer.isConfirmed ? (
						<p className="mt-4 text-xs text-muted-foreground">
							Pour se connecter à la boutique, le client choisit « Mot de passe oublié » et suit le lien reçu
							par e-mail. Le Studio n&apos;envoie aucun e-mail et ne connaît pas les mots de passe.
						</p>
					) : null}
				</CardSection>

				<CardSection
					icon={MapPin}
					title="Adresses"
					actions={access.edit ? <AddressDialog number={customer.number} /> : undefined}
				>
					{customer.addresses.length === 0 ? (
						<EmptyState icon={MapPin} title="Aucune adresse enregistrée" className="py-6" />
					) : (
						<ul className="space-y-3">
							{customer.addresses.map((address) => (
								<li key={address.id} className="rounded-md border border-border p-3">
									<div className="mb-2 flex flex-wrap gap-1.5">
										{address.defaultShipping ? (
											<StatusBadge tone="info">Livraison par défaut</StatusBadge>
										) : null}
										{address.defaultBilling ? (
											<StatusBadge tone="info">Facturation par défaut</StatusBadge>
										) : null}
										{!address.defaultShipping && !address.defaultBilling ? (
											<StatusBadge tone="neutral">Autre adresse</StatusBadge>
										) : null}
									</div>
									<AddressBlock address={address} />
									{access.edit ? (
										<div className="mt-2 flex flex-wrap gap-1">
											<AddressDialog
												number={customer.number}
												address={{
													id: address.id,
													firstName: address.firstName,
													lastName: address.lastName,
													companyName: address.companyName,
													streetAddress1: address.streetAddress1,
													streetAddress2: address.streetAddress2,
													city: address.city,
													postalCode: address.postalCode,
													countryArea: address.countryArea,
													country: address.country.code,
													phone: address.phone ?? "",
												}}
												defaults={{ shipping: address.defaultShipping, billing: address.defaultBilling }}
											/>
											<AddressRowActions
												number={customer.number}
												addressId={address.id}
												defaultShipping={address.defaultShipping}
												defaultBilling={address.defaultBilling}
											/>
										</div>
									) : null}
								</li>
							))}
						</ul>
					)}
				</CardSection>
			</div>

			{orders ? (
				<CardSection
					icon={ShoppingBag}
					title="Historique des commandes"
					description="Commandes passées avec ce compte sur la boutique du Studio."
					className="mt-6"
				>
					<DataTable
						caption="Commandes du client"
						columns={orderColumns}
						rows={orders.rows}
						rowKey={(order) => order.number}
						rowHref={(order) => `/commandes/${order.number}`}
						empty={<EmptyState icon={ShoppingBag} title="Aucune commande avec ce compte" className="py-6" />}
					/>
					{orders.pages > 1 ? (
						<nav aria-label="Pagination des commandes" className="mt-3 flex items-center justify-end gap-2">
							{orders.page > 1 ? (
								<Link
									href={`/clients/${customer.number}?page=${orders.page - 1}`}
									className={pagerClass}
									aria-label="Commandes plus récentes"
								>
									<ChevronLeft className="h-4 w-4" aria-hidden="true" />
								</Link>
							) : null}
							<span className="text-sm text-muted-foreground" aria-current="page">
								Page {orders.page} sur {orders.pages}
							</span>
							{orders.page < orders.pages ? (
								<Link
									href={`/clients/${customer.number}?page=${orders.page + 1}`}
									className={pagerClass}
									aria-label="Commandes plus anciennes"
								>
									<ChevronRight className="h-4 w-4" aria-hidden="true" />
								</Link>
							) : null}
						</nav>
					) : null}
					<p className="mt-3 text-xs text-muted-foreground">
						« Commandes » ne compte pas les commandes annulées ou expirées.
						{access.money
							? " « Total dépensé » : montants réellement encaissés moins les remboursements, commandes annulées comprises tant que l'argent n'est pas remboursé."
							: ""}
						{customer.otherChannelOrders
							? ` ${plural(customer.otherChannelOrders, "commande de ce compte appartient", "commandes de ce compte appartiennent")} à un autre canal et n'est pas affichée ici.`
							: ""}
					</p>
				</CardSection>
			) : null}

			{customer.notes ? (
				<CardSection
					icon={NotebookPen}
					title="Notes internes"
					description="Réservées à l'équipe : jamais visibles sur la boutique, dans le compte client ou dans les e-mails."
					className="mt-6"
				>
					<NoteComposer number={customer.number} />
					{customer.notes.length > 0 ? (
						<ul className="mt-4 divide-y divide-border rounded-md border border-border">
							{customer.notes.map((note) => (
								<li key={note.id} className="flex items-start gap-3 px-3 py-3">
									<div className="min-w-0 flex-1">
										<p className="whitespace-pre-line text-sm text-foreground [overflow-wrap:anywhere]">
											{note.text}
										</p>
										<p className="mt-1 text-xs text-muted-foreground">
											{note.author.name} · {formatDateTime(note.at)}
										</p>
									</div>
									{note.author.id === session.identity.id || session.roles.has("owner") ? (
										<NoteDelete number={customer.number} noteId={note.id} />
									) : null}
								</li>
							))}
						</ul>
					) : null}
				</CardSection>
			) : null}
		</>
	);
}
