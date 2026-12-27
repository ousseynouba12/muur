import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
	AlertTriangle,
	ArrowLeft,
	History,
	Info,
	Package,
	PackageCheck,
	Truck,
	UserRound,
	Wallet,
} from "lucide-react";
import { paymentBrandSrc } from "@/config/payment-brand-assets";
import { formatPhoneForDisplay, normalizePhoneNumber } from "@/lib/merchant-settings/settlement";
import type { StudioAddressFragment, StudioOrderFragment } from "@studio/gql/graphql";
import { guardPage } from "@studio/lib/auth/guard";
import { getStudioEnv } from "@studio/lib/env";
import { formatDateTime, formatMoney } from "@studio/lib/format";
import { fulfilmentBadge, paymentBadge, refundedInFullFrom } from "@studio/lib/orders/business-status";
import { buildHistory, type PaymentEventInput } from "@studio/lib/orders/history";
import {
	cancelEligibility,
	confirmEligibility,
	fulfilmentEligibility,
	methodOf,
	METHOD_LABELS,
	orderFinance,
	refundEligibility,
	refundStillDue,
	settlementEligibility,
	type FinanceInput,
	type SettlementMethod,
} from "@studio/lib/orders/settlement";
import { parseOrderNumber, readOrder, readRefundReasons } from "@studio/lib/services/order";
import { orderDeliveryCheck, readChannelDeliverySettings } from "@studio/lib/delivery/order-check";
import { AccessDenied } from "@studio/ui/access-denied";
import { CardSection } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { loadQuote } from "@studio/lib/delivery/quote-operations";
import { FREE_KIND_LABELS, deliveryFreeKind } from "@studio/lib/delivery/free-kind";
import { recoverPricingListings } from "@studio/lib/delivery/operations";
import { PricingRecoveryNotice } from "../../vitrine/livraison/pricing-recovery-notice";
import { OrderGiftCards, isGiftCardPurchase } from "./order-gift-cards";
import { QUOTE_BLOCK_MESSAGES, quoteAllowsSettlement, waitingSince } from "@studio/lib/delivery/quote";
import { notificationLogInput, parsePickupReady } from "@studio/lib/orders/notifications";
import { buildNotificationLog } from "@studio/lib/orders/notification-log";
import { NotificationsCard } from "./notifications-card";
import { PickupReadyButton } from "./pickup-ready-button";
import { GapLossDialog, GapPaymentDialog, GapRefundDialog } from "./gap-buttons";
import { isAutoOfferCode } from "@/lib/promotions/auto-offers";
import { currencyDigits, linesBeforeOrderDiscount } from "@/lib/promotions/display";
import {
	gapBlocks,
	gapFromOrder,
	gapRefundState,
	parseGapResolution,
} from "@studio/lib/giftcards/discrepancy";
import { ConfirmQuoteDialog, QuoteFeeDialog, RecheckQuoteButton, WaiveQuoteDialog } from "./quote-panel";
import {
	AcceptDeliveryButton,
	CancelOrderButton,
	ConfirmOrderButton,
	FulfilDialog,
	RefundDialog,
	SettlementDialog,
} from "./order-actions";

type Params = { params: Promise<{ numero: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
	const { numero } = await params;
	return { title: `Commande n° ${parseOrderNumber(numero) ?? ""}` };
}

function financeOf(order: StudioOrderFragment): FinanceInput | null {
	if (!order.total || !order.totalCharged || !order.totalBalance || !order.totalGrantedRefund) return null;
	return {
		status: order.status,
		chargeStatus: order.chargeStatus,
		total: order.total.gross,
		totalCharged: order.totalCharged,
		totalBalance: order.totalBalance,
		totalGrantedRefund: order.totalGrantedRefund,
		transactions: (order.transactions ?? []).map((t) => ({
			id: t.id,
			name: t.name,
			createdAt: t.createdAt,
			chargedAmount: t.chargedAmount,
			refundedAmount: t.refundedAmount,
			metadata: t.metadata,
		})),
	};
}

function personName(
	address: StudioAddressFragment | null | undefined,
	fallback?: string | null,
): string | null {
	const name = [address?.firstName, address?.lastName].filter(Boolean).join(" ").trim();
	return name || fallback || null;
}

function AddressBlock({ address }: { address: StudioAddressFragment | null | undefined }) {
	if (!address) return <p className="text-sm text-muted-foreground">Non renseignée.</p>;
	const lines = [
		personName(address),
		address.companyName,
		address.streetAddress1,
		address.streetAddress2,
		[address.postalCode, address.city, address.cityArea].filter(Boolean).join(" "),
		[address.countryArea, address.country.country].filter(Boolean).join(", "),
	].filter(Boolean);
	return (
		<address className="text-sm not-italic leading-6 text-foreground">
			{lines.map((line, index) => (
				<span key={index} className="block">
					{line}
				</span>
			))}
		</address>
	);
}

function Notice({
	tone,
	children,
	testId,
}: {
	tone: "warning" | "info" | "danger";
	children: React.ReactNode;
	testId?: string;
}) {
	const Icon = tone === "info" ? Info : AlertTriangle;
	const frame =
		tone === "danger"
			? "border-destructive/40 bg-destructive/5 text-foreground"
			: tone === "warning"
				? "border-warning/30 bg-warning/5 text-foreground"
				: "bg-surface border-border text-foreground";
	const iconColor =
		tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-hibiscus";
	return (
		<div
			data-testid={testId}
			className={`mb-4 flex items-start gap-2.5 rounded-lg border p-3 text-sm ${frame}`}
		>
			<Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
			<div className="min-w-0 flex-1">{children}</div>
		</div>
	);
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
	return (
		<div className="flex justify-between gap-3 py-1.5 text-sm">
			<dt className="text-muted-foreground">{label}</dt>
			<dd
				className={`text-right tabular-nums ${strong ? "font-semibold text-foreground" : "text-foreground"}`}
			>
				{value}
			</dd>
		</div>
	);
}

export default async function OrderPage({ params }: Params) {
	const { session, allowed } = await guardPage(["orders.view"]);
	if (!allowed) return <AccessDenied />;
	const { numero } = await params;
	const number = parseOrderNumber(numero);
	if (number === null) notFound();

	const result = await readOrder(session, number);
	if (result.status === "forbidden") return <AccessDenied />;
	if (result.status === "unavailable") {
		return (
			<>
				<PageHeader
					title={`Commande n° ${number}`}
					breadcrumbs={[{ label: "Commandes", href: "/commandes" }]}
				/>
				<ErrorState title="Commande indisponible" description={result.message} />
			</>
		);
	}
	if (!result.data) notFound();

	const { order, channel, withMoney } = result.data;
	const can = (capability: Parameters<typeof session.can>[0]) => session.can(capability).allowed;
	// « Zone de livraison à vérifier »: the server refuses payment confirmation and shipment too.
	const deliverySettings = await readChannelDeliverySettings(session, order.channel.slug);
	const deliveryCheck = orderDeliveryCheck(deliverySettings, result.data);
	const deliveryHeld = deliveryCheck.status === "held";
	// « Tarif sur devis »: a delivery request is neither paid nor shipped before its fee is final.
	// Not only while the order points at a method: Saleor detaches the pricing twin once its
	// temporary listing is withdrawn (the fee stays on the order).
	const quoteLoaded =
		order.deliveryMethod?.__typename !== "Warehouse" ? await loadQuote(session, order.id) : null;
	const quote = typeof quoteLoaded === "object" && quoteLoaded ? quoteLoaded : null;
	const quoteStatus = quote?.state.status ?? (quoteLoaded === "error" ? "unreadable" : "none");
	const quoteBlocked = !quoteAllowsSettlement(quoteStatus);
	// « Notifications de la cliente »: expected e-mails and what Saleor reported for each.
	// Gift card purchases: Saleor's automatic fulfilment e-mail says the card is issued.
	const notificationRows = buildNotificationLog(notificationLogInput(order)).map((row) =>
		row.kind === "shipment" && isGiftCardPurchase(order) ? { ...row, label: "Carte cadeau émise" } : row,
	);
	// A leftover delivery-pricing listing is withdrawn here too (authorized staff only).
	const recovery = await recoverPricingListings(session, "auto:order");
	const isPickup = order.deliveryMethod?.__typename === "Warehouse";
	const pickupName = order.metadata.find((item) => item.key === "murideen_pickup_name")?.value || null;
	const finance = withMoney ? financeOf(order) : null;
	const money = finance ? orderFinance(finance) : null;
	const currency = order.channel.currencyCode;
	// Amount-free: lets preparation staff see that an order was refunded in full.
	const refundedInFull = refundedInFullFrom(order.preparationCharged, order.preparationRefunded);
	// A gap payment (held by Studio) owed back after a cancellation.
	const gapRefund = gapRefundState(order);
	const payment = paymentBadge({
		status: order.status,
		chargeStatus: order.chargeStatus,
		refundedInFull,
		gapRefundDue: gapRefund.state === "due",
		money:
			money && order.totalBalance
				? { held: money.held, refunded: money.refunded, balance: order.totalBalance.amount }
				: null,
	});
	// Pickup orders: En préparation → Prête au retrait (Studio state) → Retirée (Saleor fulfilment).
	const pickupReady = parsePickupReady(order.pickupReady);
	// Gift card purchase: Saleor issues the cards once fully paid; nothing to prepare or ship.
	const giftCardPurchase = isGiftCardPurchase(order);
	const fulfilment = fulfilmentBadge({
		status: order.status,
		chargeStatus: order.chargeStatus,
		refundedInFull,
		pickup: order.deliveryMethod?.__typename === "Warehouse",
		pickupReady: Boolean(pickupReady),
		giftCard: giftCardPurchase,
		giftCardGapBlocked: gapBlocks(gapFromOrder(order)),
	});
	const env = getStudioEnv();
	// Order-level discount (whole-order code, automatic cart offer): Saleor's lines and subtotal are
	// net of it; shown before it, then the discount, so the rows add up.
	const orderDiscountTotal = (order.discounts ?? []).reduce((sum, d) => sum + (d.amount?.amount ?? 0), 0);
	const grossLineTotals = linesBeforeOrderDiscount(
		order.lines.map((line) => line.totalPrice?.gross.amount ?? 0),
		orderDiscountTotal,
		currencyDigits(order.channel.currencyCode),
	);
	// « Écart carte cadeau »: preparation, shipment, pickup readiness and handover wait (the server
	// refuses them too). Amounts only for finance staff.
	const gap = gapFromOrder(order);
	const gapBlocked = gapBlocks(gap);

	const enabledMethods: SettlementMethod[] = [
		channel.settlement.wave.enabled ? "wave" : null,
		channel.settlement.orangeMoney.enabled ? "orange_money" : null,
	].filter((m): m is SettlementMethod => m !== null);

	const showConfirm = can("orders.confirm") && confirmEligibility(order).ok && !quoteBlocked;
	const settleCheck = finance ? settlementEligibility(finance) : null;
	const showSettle =
		can("orders.confirmPayment") && Boolean(settleCheck?.ok) && !deliveryHeld && !quoteBlocked;
	const refundCheck = finance ? refundEligibility(finance) : null;
	// A purchased gift card is refunded through « Rembourser la carte cadeau » (deactivated first).
	const mayRefund = can("orders.refund") && Boolean(refundCheck?.ok) && !giftCardPurchase;
	const showRefund = mayRefund && env.refundsEnabled;
	const fulfilCheck = fulfilmentEligibility({
		status: order.status,
		chargeStatus: order.chargeStatus,
		refundedInFull,
	});
	const showFulfil =
		can("orders.fulfill") &&
		fulfilCheck.ok &&
		!deliveryHeld &&
		!quoteBlocked &&
		!giftCardPurchase &&
		!gapBlocked;
	const showCancel =
		can("orders.cancel") && cancelEligibility({ status: order.status, fulfillments: order.fulfillments }).ok;
	const refundReasons = showRefund ? await readRefundReasons(session) : null;
	const refundDue = finance ? refundStillDue(finance) : 0;

	const customer = personName(
		order.billingAddress,
		[order.user?.firstName, order.user?.lastName].filter(Boolean).join(" "),
	);
	const phoneRaw = order.shippingAddress?.phone || order.billingAddress?.phone || null;
	const phone = normalizePhoneNumber(phoneRaw);
	const whatsappText = encodeURIComponent(
		quoteBlocked && quoteStatus !== "unreadable"
			? `Bonjour${order.billingAddress?.firstName ? ` ${order.billingAddress.firstName}` : ""}, c'est MURIDEEN au sujet des frais de livraison de votre demande n° ${order.number}.`
			: `Bonjour${order.billingAddress?.firstName ? ` ${order.billingAddress.firstName}` : ""}, c'est MURIDEEN au sujet de votre commande n° ${order.number}.`,
	);
	const quoteCurrency = quote?.order.total?.gross.currency ?? currency;
	const quoteTotal = quote?.order.total?.gross.amount ?? null;
	const quoteCharged = quote?.order.shippingPrice?.gross.amount ?? null;
	const quoteItems =
		quote?.order.total && quote.order.shippingPrice
			? quote.order.total.gross.amount - quote.order.shippingPrice.gross.amount
			: null;
	const quoteDestination = [
		order.shippingAddress?.city,
		order.shippingAddress?.country?.code !== (deliverySettings?.home ?? null)
			? order.shippingAddress?.country?.country
			: null,
	]
		.filter(Boolean)
		.join(", ");
	// How a delivery at 0 came about (never confused): the national free delivery (an area's free
	// twin), a « Livraison offerte » code (a discount on the fee), pickup, or a fee confirmed at 0.
	const freeKind = deliveryFreeKind({
		settings: deliverySettings ?? null,
		methodId:
			order.deliveryMethod?.__typename === "ShippingMethod" ? (order.deliveryMethod.id ?? null) : null,
		pickup: order.deliveryMethod?.__typename === "Warehouse",
		quoteConfirmedAtZero: quoteStatus === "confirmed" && quote?.state.amount === 0,
		offeredRequest: Boolean(quote?.offered),
	});
	const deliveryName =
		order.deliveryMethod?.__typename === "Warehouse"
			? `Retrait : ${pickupName ?? order.deliveryMethod.name}`
			: ((order.deliveryMethod?.__typename === "ShippingMethod" ? order.deliveryMethod.name : null) ??
				order.shippingMethodName);

	const methodByTransaction = new Map((order.transactions ?? []).map((t) => [t.id, methodOf({ ...t })]));
	const paymentEvents: PaymentEventInput[] = withMoney
		? (order.transactions ?? []).flatMap((t) =>
				t.events.map((event) => {
					const method = methodByTransaction.get(t.id);
					return {
						id: event.id,
						type: event.type,
						createdAt: event.createdAt,
						pspReference: event.pspReference,
						message: event.message,
						amount: event.amount,
						createdBy: event.createdBy,
						method: method ? METHOD_LABELS[method] : t.name || null,
					};
				}),
			)
		: [];
	// « Écart carte cadeau » settled: who decided, when, and how (amounts for finance staff only).
	const gapRecord = parseGapResolution(order.giftCardDiscrepancy);
	const gapEntry = gapRecord
		? {
				id: "gift-card-gap",
				at: gapRecord.at,
				actor: gapRecord.byName ?? undefined,
				tone: "info" as const,
				title:
					gapRecord.kind === "paid"
						? "Écart carte cadeau réglé par la cliente"
						: "Écart carte cadeau : perte acceptée",
				detail: withMoney
					? gapRecord.kind === "paid"
						? `${formatMoney(gapRecord.amount, order.channel.currencyCode)} · ${gapRecord.method === "wave" ? "Wave" : "Orange Money"} · référence ${gapRecord.reference}`
						: `${formatMoney(gapRecord.amount, order.channel.currencyCode)} · ${gapRecord.reason}`
					: undefined,
			}
		: null;
	const gapRefundEntry =
		gapRecord?.kind === "paid" && gapRecord.refund
			? {
					id: "gift-card-gap-refund",
					at: gapRecord.refund.at,
					actor: gapRecord.refund.byName ?? undefined,
					tone: "info" as const,
					title: "Remboursement de l'écart carte cadeau enregistré",
					detail: withMoney
						? `${formatMoney(gapRecord.refund.amount, order.channel.currencyCode)} · ${gapRecord.refund.method === "wave" ? "Wave" : "Orange Money"} · référence ${gapRecord.refund.reference}`
						: undefined,
				}
			: null;
	// Gift card purchases: Saleor's fulfilment is the card's issue, never a shipment.
	const history = [
		...buildHistory(order.events, paymentEvents),
		...(gapEntry ? [gapEntry] : []),
		...(gapRefundEntry ? [gapRefundEntry] : []),
	]
		.sort((a, b) => b.at.localeCompare(a.at))
		.map((entry) =>
			!giftCardPurchase
				? entry
				: entry.title === "Articles expédiés"
					? { ...entry, title: "Carte cadeau émise" }
					: entry.title === "E-mail envoyé : Commande expédiée"
						? { ...entry, title: "E-mail envoyé : Carte cadeau émise" }
						: entry,
		);
	const movements = paymentEvents
		.filter((event) => event.type === "CHARGE_SUCCESS" || event.type === "REFUND_SUCCESS")
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const remainingLines = order.lines.filter((line) => line.quantityToFulfill > 0);
	const paidInFull = order.chargeStatus === "FULL" || order.chargeStatus === "OVERCHARGED";

	const cancelled = order.status === "CANCELED" || order.status === "EXPIRED";
	const remainingCount = remainingLines.reduce((sum, line) => sum + line.quantityToFulfill, 0);
	const whatsappSrc = paymentBrandSrc("whatsapp");

	return (
		<>
			<Link
				href="/commandes"
				className="mb-3 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				<ArrowLeft className="h-4 w-4" aria-hidden="true" /> Commandes
			</Link>
			<div className="mb-6 flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h1 className="font-display text-2xl font-medium leading-tight tracking-tight text-foreground sm:text-[1.75rem]">
						Commande n° {order.number}
					</h1>
					<p className="mt-1 text-sm text-muted-foreground">Passée le {formatDateTime(order.created)}</p>
				</div>
				<div className="flex flex-col items-start gap-2 sm:items-end">
					<div className="flex flex-wrap gap-2" aria-label="États de la commande">
						{quoteBlocked && quoteStatus !== "unreadable" ? (
							<StatusBadge tone="neutral">
								{quote?.offered ? "Livraison à confirmer" : "Frais de livraison à confirmer"}
							</StatusBadge>
						) : payment ? (
							<StatusBadge tone={payment.tone}>{payment.label}</StatusBadge>
						) : null}
						{fulfilment ? <StatusBadge tone={fulfilment.tone}>{fulfilment.label}</StatusBadge> : null}
					</div>
					{showCancel ? (
						<CancelOrderButton
							orderNumber={order.number}
							held={money?.held ?? 0}
							gapPaid={
								withMoney && gap.state === "resolved" && gap.resolution.kind === "paid"
									? gap.resolution.amount
									: 0
							}
							currency={currency}
						/>
					) : null}
				</div>
			</div>

			<PricingRecoveryNotice recovery={recovery} />
			{cancelled ? (
				<Notice tone="info">
					<strong className="font-semibold">
						Commande {order.status === "EXPIRED" ? "expirée" : "annulée"}.
					</strong>{" "}
					Aucun article ne sera expédié et aucun nouveau règlement ne peut être enregistré.
				</Notice>
			) : null}
			{deliveryCheck.status === "held" ? (
				<Notice tone="warning">
					{deliveryCheck.kind === "free" ? (
						<span data-testid="free-delivery-hold">
							<strong className="font-semibold">Livraison offerte à vérifier.</strong> {deliveryCheck.reason}{" "}
							La confirmation du paiement et l&apos;expédition attendent votre décision : acceptez la
							livraison offerte (MURIDEEN la prend à sa charge) ou annulez la commande. Studio ne modifie
							aucun montant.
						</span>
					) : (
						<>
							<strong className="font-semibold">Zone de livraison à vérifier.</strong> {deliveryCheck.reason}{" "}
							La confirmation du paiement et l&apos;expédition attendent votre décision : vérifiez
							l&apos;adresse avec la cliente, puis acceptez la zone ou annulez la commande. Studio ne modifie
							aucun montant.
						</>
					)}
					{can("orders.deliveryReview") ? (
						<span className="mt-2 block">
							<AcceptDeliveryButton
								orderNumber={order.number}
								area={deliveryName ?? "?"}
								kind={deliveryCheck.kind}
							/>
						</span>
					) : null}
				</Notice>
			) : deliveryCheck.status === "accepted" ? (
				<Notice tone="info">
					{deliveryCheck.kind === "free"
						? `Livraison offerte acceptée${deliveryCheck.at ? ` le ${formatDateTime(deliveryCheck.at)}` : ""} hors des conditions de la livraison offerte partout au Sénégal.`
						: `Zone de livraison acceptée${deliveryCheck.at ? ` le ${formatDateTime(deliveryCheck.at)}` : ""} malgré une adresse hors zone.`}
				</Notice>
			) : null}
			{quoteStatus !== "none" && quoteStatus !== "confirmed" ? (
				<Notice tone={quoteStatus === "waived" ? "info" : "warning"}>
					<div data-testid="quote-notice">
						<strong className="font-semibold">
							{quoteStatus === "pending"
								? quote?.offered
									? "Livraison offerte à confirmer."
									: "Livraison à chiffrer."
								: quoteStatus === "priced"
									? quote?.offered
										? "Livraison à confirmer."
										: "Frais de livraison à confirmer."
									: quoteStatus === "waived"
										? "Livraison sans frais de livraison (décision enregistrée)."
										: "Frais de livraison à vérifier."}
						</strong>{" "}
						{quoteStatus === "pending" && quote?.offered
							? `Demande de livraison${quoteDestination ? ` vers ${quoteDestination}` : ""}, en attente depuis ${waitingSince(order.created)}. La livraison est offerte partout au Sénégal (articles ${formatMoney(quote.offered.subtotal, quoteCurrency)} au prix d'origine, seuil ${formatMoney(quote.offered.threshold, quoteCurrency)}) : il n'y a pas de frais à calculer. Vérifiez avec la cliente que vous pouvez livrer cette adresse, puis confirmez la livraison offerte — ou annulez la commande. Le règlement attend cette confirmation logistique.`
							: quoteStatus === "pending"
								? `Demande de livraison${quoteDestination ? ` vers ${quoteDestination}` : ""}, en attente depuis ${waitingSince(order.created)}. Contactez la cliente, convenez des frais, puis fixez-les ici. Aucun paiement n'est demandé avant leur confirmation.`
								: quoteStatus === "priced" && quote?.offered
									? `Livraison offerte enregistrée${quoteTotal !== null ? ` · total de la commande : ${formatMoney(quoteTotal, quoteCurrency)}` : ""}. Dès que la livraison à cette adresse est confirmée avec la cliente, envoyez les instructions de règlement.`
									: quoteStatus === "priced" && quote?.state.amount != null
										? `Frais fixés à ${formatMoney(quote.state.amount, quoteCurrency)}${quoteCharged !== null && quoteCharged !== quote.state.amount ? ` (${formatMoney(quoteCharged, quoteCurrency)} avec les taxes du pays de livraison)` : ""}${quoteTotal !== null ? ` · nouveau total de la commande : ${formatMoney(quoteTotal, quoteCurrency)}` : ""}. Une fois l'accord de la cliente obtenu, confirmez-les : elle recevra les instructions de règlement.`
										: quoteStatus === "waived"
											? ""
											: QUOTE_BLOCK_MESSAGES[quoteStatus as keyof typeof QUOTE_BLOCK_MESSAGES]}
						{can("orders.deliveryQuote") && quoteStatus !== "waived" ? (
							<span className="mt-2 flex flex-wrap gap-2">
								{quoteStatus === "pending" || quoteStatus === "priced" || quoteStatus === "mismatch" ? (
									<QuoteFeeDialog
										orderNumber={order.number}
										itemsTotal={quoteItems}
										currency={quoteCurrency}
										current={quoteStatus === "priced" ? (quote?.state.amount ?? null) : null}
										offered={Boolean(quote?.offered)}
									/>
								) : null}
								{(quoteStatus === "priced" || quoteStatus === "confirming") && quote?.state.amount != null ? (
									<ConfirmQuoteDialog
										orderNumber={order.number}
										amount={quoteCharged ?? quote.state.amount}
										total={quoteTotal}
										currency={quoteCurrency}
										resume={quoteStatus === "confirming"}
										offered={Boolean(quote?.offered)}
									/>
								) : null}
								{quoteStatus === "interrupted" ? <RecheckQuoteButton orderNumber={order.number} /> : null}
								{quoteStatus === "locked" ? <WaiveQuoteDialog orderNumber={order.number} /> : null}
							</span>
						) : null}
					</div>
				</Notice>
			) : null}
			{refundDue > 0 ? (
				<Notice tone="warning">
					<strong className="font-semibold">Remboursement à effectuer.</strong>{" "}
					{formatMoney(refundDue, currency)} reçu n&apos;a pas encore été remboursé. Rendez l&apos;argent à la
					cliente par Wave ou Orange Money, puis enregistrez le remboursement.
				</Notice>
			) : null}
			{gap.state === "open" || gap.state === "unreadable" ? (
				<Notice tone="danger" testId="gift-card-gap">
					<strong className="font-semibold">Écart carte cadeau à régulariser.</strong>{" "}
					{gap.state === "unreadable"
						? "Les cartes cadeaux de cette commande ne peuvent pas être vérifiées pour le moment : la préparation reste bloquée. Rechargez la page."
						: withMoney
							? `Cette commande compte ${formatMoney(gap.counted, currency)} de carte cadeau, mais les cartes n'ont été débitées que de ${formatMoney(gap.debited, currency)}. ${formatMoney(gap.uncovered, currency)} ne sont couverts par aucune carte.`
							: "Une partie de cette commande n'est couverte par aucune carte cadeau."}{" "}
					Préparation, expédition, retrait et remise sont bloqués jusqu&apos;au règlement de l&apos;écart
					{withMoney ? " : faites régler ce montant à la cliente, ou annulez la commande." : "."}
					{gap.state === "open" && (can("giftcards.gap.settle") || can("giftcards.gap.writeoff")) ? (
						<span className="mt-3 grid gap-2 sm:grid-cols-2">
							{can("giftcards.gap.settle") ? (
								<GapPaymentDialog orderNumber={order.number} uncovered={gap.uncovered} currency={currency} />
							) : null}
							{can("giftcards.gap.writeoff") ? (
								<GapLossDialog orderNumber={order.number} uncovered={gap.uncovered} currency={currency} />
							) : null}
						</span>
					) : null}
				</Notice>
			) : null}
			{gap.state === "resolved" ? (
				<Notice tone="info" testId="gift-card-gap-resolved">
					<strong className="font-semibold">Écart carte cadeau régularisé.</strong>{" "}
					{gap.resolution.kind === "paid"
						? `${withMoney ? `${formatMoney(gap.resolution.amount, currency)} réglés` : "Réglé"} par la cliente (${gap.resolution.method === "wave" ? "Wave" : "Orange Money"}${withMoney ? `, référence ${gap.resolution.reference}` : ""}) le ${formatDateTime(gap.resolution.at)}${gap.resolution.byName ? `, enregistré par ${gap.resolution.byName}` : ""}.`
						: `Perte${withMoney ? ` de ${formatMoney(gap.resolution.amount, currency)}` : ""} acceptée le ${formatDateTime(gap.resolution.at)}${gap.resolution.byName ? ` par ${gap.resolution.byName}` : ""}${withMoney ? ` : « ${gap.resolution.reason} »` : ""}.`}{" "}
					La préparation est possible.
					{withMoney && gap.resolution.kind === "paid" ? (
						<span className="mt-1 block text-muted-foreground">
							Ce règlement est noté dans l&apos;historique, hors des règlements de la commande : en cas
							d&apos;annulation, remboursez-le à part.
						</span>
					) : null}
				</Notice>
			) : null}
			{withMoney && gapRefund.state === "due" ? (
				<Notice tone="warning" testId="gift-card-gap-refund-due">
					<strong className="font-semibold">
						Remboursement de l&apos;écart carte cadeau à effectuer : {formatMoney(gapRefund.amount, currency)}
						.
					</strong>{" "}
					La cliente avait réglé cet écart à part (
					{gapRefund.payment.method === "wave" ? "Wave" : "Orange Money"}, référence{" "}
					{gapRefund.payment.reference}, le {formatDateTime(gapRefund.payment.at)}). Ce montant n&apos;est pas
					dans les règlements de la commande : remboursez-le à part par Wave ou Orange Money, puis enregistrez
					ce remboursement. La commande reste dans « À rembourser » jusque-là.
					{can("orders.refund") ? (
						<span className="mt-3 block sm:max-w-sm">
							<GapRefundDialog
								orderNumber={order.number}
								amount={gapRefund.amount}
								currency={currency}
								paidWith={`par ${gapRefund.payment.method === "wave" ? "Wave" : "Orange Money"}, référence ${gapRefund.payment.reference}, le ${formatDateTime(gapRefund.payment.at)}`}
							/>
						</span>
					) : null}
				</Notice>
			) : null}
			{withMoney && gapRefund.state === "refunded" ? (
				<Notice tone="info" testId="gift-card-gap-refunded">
					<strong className="font-semibold">Écart carte cadeau remboursé.</strong>{" "}
					{formatMoney(gapRefund.refund.amount, currency)} rendus par{" "}
					{gapRefund.refund.method === "wave" ? "Wave" : "Orange Money"} (référence{" "}
					{gapRefund.refund.reference}), enregistré le {formatDateTime(gapRefund.refund.at)}
					{gapRefund.refund.byName ? ` par ${gapRefund.refund.byName}` : ""}.
				</Notice>
			) : null}
			{money && money.overpaid > 0 ? (
				<Notice tone="warning">
					<strong className="font-semibold">Trop-perçu de {formatMoney(money.overpaid, currency)}.</strong> La
					cliente a payé plus que le montant dû. Rien n&apos;a été modifié automatiquement.
				</Notice>
			) : null}

			<div className="grid gap-6 xl:grid-cols-3">
				<div className="space-y-6 xl:col-span-2">
					<CardSection title="Articles commandés">
						<ul className="-my-3 divide-y divide-border">
							{order.lines.map((line, lineIndex) => {
								const variant = variantLabel(line);
								const quantities = [
									`Quantité : ${line.quantity}`,
									line.quantityFulfilled > 0
										? `${giftCardPurchase ? "émise" : "expédié"} ${line.quantityFulfilled}`
										: null,
									line.quantityToFulfill > 0 && line.quantityFulfilled > 0 && !cancelled
										? `reste ${line.quantityToFulfill}`
										: null,
									line.quantityToFulfill > 0 && cancelled ? `annulé ${line.quantityToFulfill}` : null,
								].filter(Boolean);
								return (
									<li key={line.id} className="flex gap-3 py-3">
										<div className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-card">
											{line.thumbnail ? (
												<Image
													src={line.thumbnail.url}
													alt={line.thumbnail.alt || line.productName}
													width={64}
													height={64}
													unoptimized
													className="h-full w-full object-cover"
												/>
											) : null}
										</div>
										<div className="min-w-0 flex-1">
											<p className="font-medium text-foreground">{line.productName}</p>
											{variant ? <p className="text-sm text-muted-foreground">{variant}</p> : null}
											<p className="mt-0.5 text-sm text-muted-foreground">{quantities.join(" · ")}</p>
										</div>
										{line.unitPrice && line.totalPrice ? (
											<div className="shrink-0 text-right text-sm tabular-nums">
												{line.undiscountedUnitPrice &&
												line.undiscountedUnitPrice.gross.amount * line.quantity >
													(grossLineTotals[lineIndex] ?? line.totalPrice.gross.amount) + 0.5 ? (
													<p
														className="text-xs text-muted-foreground line-through"
														data-testid="line-original-price"
													>
														{formatMoney(
															line.undiscountedUnitPrice.gross.amount * line.quantity,
															line.undiscountedUnitPrice.gross.currency,
														)}
													</p>
												) : null}
												<p className="font-medium text-foreground">
													{formatMoney(
														grossLineTotals[lineIndex] ?? line.totalPrice.gross.amount,
														line.totalPrice.gross.currency,
													)}
												</p>
												{line.quantity > 1 ? (
													<p className="text-xs text-muted-foreground">
														{line.quantity} ×{" "}
														{formatMoney(line.unitPrice.gross.amount, line.unitPrice.gross.currency)}
													</p>
												) : null}
											</div>
										) : null}
									</li>
								);
							})}
						</ul>
						{order.subtotal && order.total && order.shippingPrice ? (
							<dl className="mt-4 border-t border-border pt-3">
								<Row
									label="Sous-total"
									value={formatMoney(order.subtotal.gross.amount + orderDiscountTotal, currency)}
								/>
								{(order.discounts ?? []).map((discount, index) => (
									<Row
										key={index}
										label={discountLabel(discount.name, order.voucherCode)}
										value={`−${formatMoney(discount.amount.amount, currency)}`}
									/>
								))}
								{giftCardPurchase ? null : (
									<Row
										label="Livraison"
										value={
											quoteStatus === "pending" || quoteStatus === "locked"
												? quote?.offered
													? "Offerte, à confirmer"
													: "À chiffrer"
												: order.shippingPrice.gross.amount === 0 && freeKind
													? `${FREE_KIND_LABELS[freeKind]} · ${formatMoney(0, currency)}`
													: formatMoney(order.shippingPrice.gross.amount, currency)
										}
									/>
								)}
								<Row
									label="Total de la commande"
									value={formatMoney(order.total.gross.amount, currency)}
									strong
								/>
							</dl>
						) : null}
					</CardSection>

					{money ? (
						<CardSection title="Règlement" icon={Wallet}>
							{quoteBlocked ? (
								<p className="mb-2 rounded-md bg-accent/50 px-3 py-2 text-sm text-foreground">
									{quote?.offered
										? "Livraison offerte : aucun règlement n'est demandé avant la confirmation que la livraison est possible. Le montant ci-dessous est celui à régler ensuite."
										: "Aucun règlement n'est demandé avant la confirmation des frais de livraison : le montant ci-dessous n'est pas encore définitif."}
								</p>
							) : null}
							<dl>
								<Row label="Total de la commande" value={formatMoney(money.total, currency)} />
								<Row label="Montant reçu" value={formatMoney(money.received, currency)} />
								<Row label="Remboursé à la cliente" value={formatMoney(money.refunded, currency)} />
							</dl>
							{/* Saleor's "granted refund" is the decision, "Remboursé" the money actually returned. They
							    match once a refund is recorded, so only a gap between them is shown. */}
							{money.granted - money.refunded > 0.0005 ? (
								<p className="mt-1 text-xs text-muted-foreground">
									Dont {formatMoney(money.granted - money.refunded, currency)} accordé mais pas encore
									enregistré comme remboursé.
								</p>
							) : null}
							<div className="mt-2 flex items-baseline justify-between gap-3 border-t border-border pt-3">
								<span className="font-semibold text-foreground">
									{cancelled
										? "Reste à rembourser"
										: money.overpaid > 0
											? "Trop-perçu à rembourser"
											: "Reste à régler"}
								</span>
								<span
									className={`text-xl font-semibold tabular-nums ${(cancelled && money.held > 0) || money.overpaid > 0 ? "text-warning" : "text-foreground"}`}
								>
									{formatMoney(
										cancelled ? money.held : money.overpaid > 0 ? money.overpaid : money.outstanding,
										currency,
									)}
								</span>
							</div>
							{cancelled ? (
								<>
									<p className="mt-1 text-xs text-muted-foreground">
										{money.held > 0
											? "Commande annulée : rendez cette somme à la cliente, puis enregistrez le remboursement."
											: gapRefund.state === "due"
												? "Aucun règlement de la commande à rendre ; l'écart carte cadeau réglé à part reste à rembourser (ci-dessus)."
												: money.refunded > 0
													? "Commande annulée et entièrement remboursée."
													: gapRefund.state === "refunded"
														? "Commande annulée : l'écart carte cadeau réglé à part a été remboursé."
														: "Commande annulée : aucun règlement n'avait été reçu."}
									</p>
									{money.held > 0 && gapRefund.state === "due" ? (
										<p className="mt-1 text-xs text-warning">
											S&apos;y ajoute l&apos;écart carte cadeau réglé à part :{" "}
											{formatMoney(gapRefund.amount, currency)} (ci-dessus).
										</p>
									) : null}
								</>
							) : null}

							<div className="mt-4 space-y-2">
								{showSettle ? (
									<SettlementDialog
										orderNumber={order.number}
										currency={currency}
										outstanding={money.outstanding}
										methods={enabledMethods}
										willConfirm={
											order.status === "UNCONFIRMED" &&
											order.channel.orderSettings.automaticallyConfirmAllNewOrders
										}
									/>
								) : !cancelled && refundedInFull ? (
									<p className="text-sm text-muted-foreground">
										Commande entièrement remboursée : elle ne sera pas expédiée.
									</p>
								) : !cancelled && money.outstanding <= 0 ? (
									<p className="text-sm text-success">Commande entièrement réglée.</p>
								) : can("orders.confirmPayment") ? null : (
									<p className="text-sm text-muted-foreground">
										Votre compte ne peut pas enregistrer de règlement.
									</p>
								)}
								{showRefund && refundReasons?.status === "ok" ? (
									<RefundDialog
										orderNumber={order.number}
										currency={currency}
										received={money.received}
										refunded={money.refunded}
										refundable={money.held}
										reasons={refundReasons.data}
										cancelled={cancelled}
									/>
								) : null}
								{mayRefund && !env.refundsEnabled ? (
									<p className="text-xs text-muted-foreground">
										L&apos;enregistrement des remboursements sera activé après l&apos;installation de
										l&apos;e-mail « Remboursement enregistré ».
									</p>
								) : null}
							</div>

							<h3 className="mb-2 mt-6 text-sm font-semibold text-foreground">Mouvements</h3>
							{movements.length > 0 ? (
								<ul className="divide-y divide-border rounded-md border border-border">
									{movements.map((event) => (
										<li key={event.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
											<span className="min-w-0">
												<span className="block font-medium text-foreground">
													{event.type === "CHARGE_SUCCESS" ? "Règlement reçu" : "Remboursement"}
													{event.method ? ` · ${event.method}` : ""}
												</span>
												<span className="block break-all text-xs text-muted-foreground">
													{[
														formatDateTime(event.createdAt),
														event.pspReference ? `réf. ${event.pspReference}` : null,
													]
														.filter(Boolean)
														.join(" · ")}
												</span>
											</span>
											<span
												className={`shrink-0 tabular-nums ${event.type === "REFUND_SUCCESS" ? "text-warning" : "text-foreground"}`}
											>
												{event.type === "REFUND_SUCCESS" ? "−" : ""}
												{formatMoney(event.amount.amount, event.amount.currency)}
											</span>
										</li>
									))}
								</ul>
							) : (
								<p className="text-sm text-muted-foreground">Aucun règlement enregistré.</p>
							)}
						</CardSection>
					) : null}

					<OrderGiftCards
						session={session}
						order={order}
						currency={currency}
						held={money ? money.held : null}
					/>
				</div>

				<div className="space-y-6">
					<CardSection title="Cliente" icon={UserRound}>
						<p className="font-medium text-foreground">{customer ?? "Cliente sans nom"}</p>
						{order.userEmail ? (
							<a
								href={`mailto:${order.userEmail}`}
								className="block break-all text-sm text-hibiscus hover:underline"
							>
								{order.userEmail}
							</a>
						) : null}
						{phone ? (
							<>
								<p className="mt-0.5 text-sm text-foreground">{formatPhoneForDisplay(phone)}</p>
								<a
									href={`https://wa.me/${phone}?text=${whatsappText}`}
									target="_blank"
									rel="noopener noreferrer"
									className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-success/40 bg-success/5 px-3 text-sm font-medium text-success hover:bg-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									{whatsappSrc ? <Image src={whatsappSrc} alt="" width={18} height={18} /> : null}
									Contacter sur WhatsApp
								</a>
								<p className="mt-1.5 text-xs text-muted-foreground">
									Numéro indiqué par la cliente à la commande (pas votre numéro de règlement).
								</p>
							</>
						) : (
							<p className="mt-1 text-sm text-warning" data-testid="phone-missing">
								{phoneRaw ? (
									"Numéro de téléphone invalide : contact WhatsApp impossible."
								) : (
									<>
										<strong className="font-semibold">Téléphone manquant.</strong> Commande passée sans numéro
										(en dehors de la boutique) : contactez la cliente par e-mail.
									</>
								)}
							</p>
						)}
						{order.customerNote ? (
							<p className="mt-3 rounded-md bg-accent/50 p-2 text-sm text-foreground">
								« {order.customerNote} »
							</p>
						) : null}
					</CardSection>

					<NotificationsCard
						orderNumber={order.number}
						rows={notificationRows}
						canResend={(row) =>
							can("orders.resendEmail") || (row.kind === "pickup_ready" && can("orders.fulfill"))
						}
					/>

					<CardSection title={isPickup ? "Retrait" : "Livraison"} icon={Truck}>
						<p className="mb-2 text-sm font-medium text-foreground">
							{giftCardPurchase
								? "Aucune livraison : carte cadeau envoyée par e-mail"
								: (deliveryName ?? "Mode de livraison non renseigné")}
						</p>
						{!giftCardPurchase && freeKind ? (
							<p className="mb-2 text-sm text-muted-foreground" data-testid="delivery-free-kind">
								{FREE_KIND_LABELS[freeKind]}
							</p>
						) : null}
						{giftCardPurchase ? null : <AddressBlock address={order.shippingAddress} />}
						<h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
							Facturation
						</h3>
						{sameAddress(order.billingAddress, order.shippingAddress) ? (
							<p className="text-sm text-muted-foreground">
								Identique à l&apos;adresse {isPickup ? "du point de retrait" : "de livraison"}.
							</p>
						) : (
							<AddressBlock address={order.billingAddress} />
						)}
					</CardSection>

					{giftCardPurchase ? null : (
						<CardSection
							title={isPickup ? "Préparation et retrait" : "Préparation et expédition"}
							icon={Package}
						>
							{cancelled ? (
								<p className="text-sm text-foreground">
									Commande {order.status === "EXPIRED" ? "expirée" : "annulée"} : aucun article ne sera
									expédié.
									{order.lines.some((l) => l.quantityToFulfill > 0) ? (
										<span className="block text-muted-foreground">
											{order.lines.reduce((sum, l) => sum + l.quantityToFulfill, 0)} article(s) annulé(s)
											{order.lines.some((l) => l.quantityFulfilled > 0)
												? `, ${order.lines.reduce((sum, l) => sum + l.quantityFulfilled, 0)} déjà expédié(s) avant l'annulation.`
												: "."}
										</span>
									) : null}
								</p>
							) : remainingCount === 0 ? (
								<p className="text-sm text-success">
									Tous les articles sont {isPickup ? "remis" : "expédiés"}.
								</p>
							) : (
								<p className="text-sm text-foreground">
									{remainingCount} article{remainingCount > 1 ? "s" : ""} à{" "}
									{isPickup ? "remettre" : "expédier"}.
									{deliveryHeld ? (
										<span className="block text-muted-foreground">
											En attente de la vérification de la zone de livraison.
										</span>
									) : quoteBlocked ? (
										<span className="block text-muted-foreground">
											{quote?.offered
												? "En attente de la confirmation de la livraison offerte."
												: "En attente de la confirmation des frais de livraison."}
										</span>
									) : gapBlocked ? (
										<span className="block text-destructive" data-testid="fulfil-gap-blocked">
											Bloquée : écart carte cadeau à régulariser.
										</span>
									) : null}
									{!fulfilCheck.ok ? (
										<span className="block text-muted-foreground">{fulfilReason(fulfilCheck.reason)}</span>
									) : null}
								</p>
							)}

							{isPickup && pickupReady && !cancelled && remainingCount > 0 ? (
								<p className="mt-2 text-sm text-foreground" data-testid="pickup-ready">
									Prête au retrait depuis le {formatDateTime(pickupReady.at)}.{" "}
									<span className="text-muted-foreground">
										{pickupReady.email === "sent"
											? "La cliente a été prévenue par e-mail."
											: pickupReady.email === "unknown"
												? "Envoi de l'e-mail non confirmé."
												: "L'e-mail n'a pas été envoyé."}
									</span>
								</p>
							) : null}
							{!cancelled && remainingCount > 0 ? (
								<div className="mt-4 space-y-2">
									{isPickup && showFulfil && (!pickupReady || pickupReady.email !== "sent") ? (
										<PickupReadyButton orderNumber={order.number} resend={Boolean(pickupReady)} />
									) : null}
									{showFulfil ? (
										<FulfilDialog
											pickup={isPickup}
											orderNumber={order.number}
											lines={remainingLines.map((line) => ({
												id: line.id,
												name: line.productName,
												variant: variantLabel(line),
												remaining: line.quantityToFulfill,
											}))}
										/>
									) : (
										<button
											type="button"
											disabled
											className="inline-flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-md border border-border bg-card text-sm font-medium text-muted-foreground"
										>
											<PackageCheck className="h-4 w-4" aria-hidden="true" />
											Préparer la commande
										</button>
									)}
									{/* Saleor confirms an order itself once it is fully paid (channel setting); a paid
								    order still unconfirmed (e.g. a granted refund lowered what is due, or a channel
								    without automatic confirmation) needs this explicit step before preparation. */}
									{showConfirm && paidInFull ? (
										<ConfirmOrderButton orderNumber={order.number} primary />
									) : null}
								</div>
							) : null}

							{order.fulfillments.length > 0 ? (
								<ul className="mt-4 divide-y divide-border rounded-md border border-border">
									{order.fulfillments.map((f) => (
										<li key={f.id} className="px-3 py-2.5 text-sm">
											<span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
												{isPickup ? "Remise" : "Expédition"} n° {f.fulfillmentOrder}
												<StatusBadge
													tone={
														f.status === "CANCELED"
															? "danger"
															: f.status === "FULFILLED"
																? "success"
																: "neutral"
													}
												>
													{f.status === "FULFILLED"
														? isPickup
															? "Remise"
															: "Expédiée"
														: f.status === "CANCELED"
															? "Annulée"
															: f.status === "RETURNED"
																? "Retournée"
																: "En attente"}
												</StatusBadge>
											</span>
											<span className="block text-xs text-muted-foreground">
												{[
													formatDateTime(f.created),
													f.warehouse?.name,
													f.trackingNumber ? `suivi ${f.trackingNumber}` : null,
												]
													.filter(Boolean)
													.join(" · ")}
											</span>
											<span className="block text-xs text-muted-foreground">
												{(f.lines ?? [])
													.map((l) => `${l.quantity} × ${l.orderLine?.productName ?? "article"}`)
													.join(", ")}
											</span>
										</li>
									))}
								</ul>
							) : null}
						</CardSection>
					)}
				</div>
			</div>

			<CardSection title="Historique" icon={History} className="mt-6">
				{/* Chronological: the order's story from placement to today. */}
				<ol className="relative ml-1 space-y-4 border-l border-border pl-5">
					{[...history].reverse().map((entry) => (
						<li key={entry.id} className="relative">
							<span
								aria-hidden="true"
								className={`border-surface absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 ${
									entry.tone === "success"
										? "bg-success"
										: entry.tone === "danger"
											? "bg-destructive"
											: entry.tone === "warning"
												? "bg-warning"
												: "bg-muted-foreground"
								}`}
							/>
							<div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
								<time
									dateTime={entry.at}
									className="shrink-0 text-xs tabular-nums text-muted-foreground sm:w-40"
								>
									{formatDateTime(entry.at)}
								</time>
								<div className="min-w-0">
									<p className="text-sm font-medium text-foreground">{entry.title}</p>
									{entry.detail ? (
										<p className="break-words text-xs text-muted-foreground">{entry.detail}</p>
									) : null}
									{entry.actor ? <p className="text-xs text-muted-foreground">par {entry.actor}</p> : null}
								</div>
							</div>
						</li>
					))}
				</ol>
			</CardSection>
		</>
	);
}

/**
 * How an order-level discount is named for staff: the code the customer typed, or the automatic
 * offer's name (its hidden code is never shown).
 */
function discountLabel(name: string | null | undefined, voucherCode: string | null | undefined): string {
	if (voucherCode && isAutoOfferCode(voucherCode)) return `Offre sur le panier${name ? ` · ${name}` : ""}`;
	if (voucherCode) return `Code promo ${voucherCode}${name ? ` · ${name}` : ""}`;
	return `Réduction${name ? ` · ${name}` : ""}`;
}

/** The reason preparation is unavailable, in the merchant's words. */
function fulfilReason(reason: string): string {
	return reason === "La commande doit être entièrement réglée avant la préparation."
		? "Le règlement intégral est nécessaire avant expédition."
		: reason;
}

function sameAddress(
	a: StudioAddressFragment | null | undefined,
	b: StudioAddressFragment | null | undefined,
): boolean {
	if (!a || !b) return false;
	const key = (x: StudioAddressFragment) =>
		[x.firstName, x.lastName, x.streetAddress1, x.streetAddress2, x.city, x.postalCode, x.country.code].join(
			"|",
		);
	return key(a) === key(b);
}

function variantLabel(line: StudioOrderFragment["lines"][number]): string | null {
	const attributes = (line.variant?.attributes ?? [])
		.map((a) => {
			const values = a.values
				.map((v) => v.name)
				.filter(Boolean)
				.join(", ");
			return values ? `${a.attribute.name ?? ""} : ${values}`.trim() : null;
		})
		.filter(Boolean);
	return attributes.length ? attributes.join(" · ") : line.variantName || null;
}
