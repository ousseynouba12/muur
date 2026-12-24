/** Studio is French-only: a typed message catalogue, no runtime i18n. */
import type { SignInFailure } from "@studio/lib/auth/sign-in";

export const signInMessages: Record<SignInFailure, string> = {
	invalid_input: "Saisissez une adresse e-mail valide et votre mot de passe.",
	invalid_credentials: "Adresse e-mail ou mot de passe incorrect.",
	rate_limited: "Trop de tentatives. Patientez quelques minutes avant de réessayer.",
	throttled: "Trop de tentatives. Patientez quelques instants avant de réessayer.",
	unavailable: "Le service est momentanément indisponible. Réessayez dans un instant.",
	not_staff: "Ce compte n'a pas accès au Studio MURIDEEN.",
	inactive: "Ce compte est désactivé. Contactez la gérance de la boutique.",
	no_channel_access: "Ce compte n'a pas accès à la boutique gérée par ce Studio.",
};

export const sessionNotices: Record<string, string> = {
	session_expiree: "Votre session a expiré. Reconnectez-vous.",
	deconnexion: "Vous êtes déconnecté·e.",
	deconnexion_partout: "Vous êtes déconnecté·e de tous vos appareils.",
	acces_retire: "Votre accès au Studio a changé. Reconnectez-vous.",
};

export const capabilityLabels = {
	"studio.access": "Accès au Studio",
	"overview.view": "Vue d'ensemble",
	"orders.view": "Commandes — consultation",
	"orders.fulfill": "Commandes — préparation et expédition",
	"orders.confirm": "Commandes — confirmation",
	"orders.confirmPayment": "Commandes — enregistrement des règlements",
	"orders.refund": "Commandes — enregistrement des remboursements",
	"orders.cancel": "Commandes — annulation",
	"finance.view": "Montants encaissés et à encaisser",
	"catalogue.manage": "Catalogue",
	"catalogue.delete": "Catalogue — suppression de produits",
	"inventory.manage": "Inventaire",
	"inventory.settings": "Stocks — seuil d'alerte",
	"customers.view": "Clients — consultation",
	"customers.edit": "Clients — coordonnées",
	"customers.notes": "Clients — notes internes",
	"customers.deactivate": "Clients — désactivation de compte",
	"vitrine.view": "Ma vitrine — consultation",
	"vitrine.edit": "Ma vitrine — bandeau d'annonce et page À propos",
	"vitrine.merchandising": "Ma vitrine — bannière, collections à la une et À découvrir",
	"vitrine.contact": "Ma vitrine — contact et réseaux (propriétaire)",
	"settlement.view": "Moyens de règlement — consultation (propriétaire)",
	"settlement.manage": "Moyens de règlement — modification (propriétaire)",
	"livraison.view": "Livraison — consultation",
	"livraison.manage": "Livraison — zones, tarifs et délais",
	"livraison.pickup": "Livraison — point de retrait",
	"orders.deliveryReview": "Commandes — zone de livraison à vérifier",
	"orders.deliveryQuote": "Commandes — frais de livraison sur devis",
	"orders.resendEmail": "Commandes — renvoyer un e-mail à la cliente",
	"giftcards.manage": "Cartes cadeaux",
	"gallery.view": "Bibliothèque de composants (interne)",
} as const;
