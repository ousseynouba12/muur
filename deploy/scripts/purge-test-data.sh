#!/usr/bin/env bash
# Removes transactional TEST data with Saleor's own command (`clearorders --delete-customers`):
# orders, checkouts, payments and transactions, issued gift cards and customer accounts (staff
# accounts are kept). The catalogue, prices, stock levels, configuration, Studio settings and
# media are NOT touched. Use only on a store where no real customer exists yet (before launch).
. "$(dirname "$0")/lib.sh"
[ "${1:-}" = --yes ] || die "deletes every order, checkout, payment, issued gift card and customer: add --yes"
counts() { dc exec -T api python manage.py shell -c "
from saleor.order.models import Order; from saleor.account.models import User; from saleor.giftcard.models import GiftCard; from saleor.checkout.models import Checkout
print(f'orders={Order.objects.count()} customers={User.objects.filter(is_staff=False).count()} giftcards={GiftCard.objects.count()} checkouts={Checkout.objects.count()}')" 2>/dev/null | tail -1; }
log "before: $(counts)"
"$DEPLOY_DIR/scripts/backup.sh"
dc exec -T api python manage.py clearorders --delete-customers
log "after:  $(counts)"
