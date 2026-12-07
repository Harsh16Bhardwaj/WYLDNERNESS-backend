import { createHash } from 'node:crypto';
import { mutateStore } from '../../repositories/auth.repository.js';
import { HttpError } from '../../utils/http-error.js';
import { readInitialInventory } from '../catalogue/inventory.js';
import { buildCartQuote, verifyApprovedQuote } from '../cart/cart.service.js';
import type { OrderRequest, Order } from '../commerce/commerce.schema.js';
import { initialTracking, publicOrder } from '../tracking/tracking.service.js';
import type { UserRecord } from '../auth/auth.types.js';

export async function createOrder(input: OrderRequest, user: UserRecord) {
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        items: [...input.items].sort((a, b) => a.variantId.localeCompare(b.variantId)),
        addressId: input.addressId,
        couponCode: input.couponCode ?? null,
        paymentMethod: input.paymentMethod,
      }),
    )
    .digest('hex');

  return mutateStore(async (store) => {
    if (
      !store.users.some(
        (current) => current.id === user.id && current.tokenVersion === user.tokenVersion,
      )
    ) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Your session changed. Sign in again.');
    }

    const existing = store.orders.find(
      (order) => order.userId === user.id && order.idempotencyKey === input.idempotencyKey,
    );
    if (existing) {
      if (existing.requestFingerprint !== fingerprint) {
        throw new HttpError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This purchase key was already used for a different request.',
        );
      }
      return {
        order: publicOrder(existing, store),
        replayed: true,
      };
    }

    const address = store.addresses.find(
      (address) => address.id === input.addressId && address.userId === user.id,
    );
    if (!address) {
      throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'Choose one of your saved delivery addresses.');
    }

    const inventory = store.inventory ?? (await readInitialInventory());
    const quote = buildCartQuote(input, store, inventory, user.id);
    if (!quote.canCheckout) {
      throw new HttpError(
        409,
        'CART_CHANGED',
        quote.issues.map((issue) => issue.message).join(' '),
      );
    }
    if (!verifyApprovedQuote(quote, input.quoteToken, user.id)) {
      throw new HttpError(
        409,
        'QUOTE_CHANGED',
        'Your pricing or offer changed. Review a fresh quote before placing the order.',
      );
    }

    const number = String(store.orders.length + 1).padStart(6, '0');
    const id = `WYLD-ORD-${number}`;
    const trackingId = `WYLD-TRK-${number}`;
    const now = Date.now();
    const placedAt = new Date(now).toISOString();
    const items = quote.items.map(
      ({ availableStock: _stock, maxOrderQuantity: _limit, collectionGroup: _group, ...item }) =>
        item,
    );
    const order: Order = {
      id,
      trackingId,
      userId: user.id,
      items,
      shippingAddress: { ...address },
      originalTotalMinor: quote.originalTotalMinor,
      subtotalMinor: quote.subtotalMinor,
      productSavingsMinor: quote.productSavingsMinor,
      couponSavingsMinor: quote.couponSavingsMinor,
      deliveryChargeMinor: quote.deliveryChargeMinor,
      totalSavingsMinor: quote.totalSavingsMinor,
      payableMinor: quote.payableMinor,
      couponCode: quote.appliedCoupon,
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: fingerprint,
      placedAt,
    };

    // Stock, redemption, order and tracking become visible in the same file replacement.
    store.inventory = { ...inventory };
    for (const item of items) {
      store.inventory[item.variantId]! -= item.quantity;
    }
    store.orders.push(order);
    store.trackingRecords.push(initialTracking(id, trackingId, now));
    if (quote.appliedCoupon) {
      store.couponRedemptions.push({
        userId: user.id,
        code: quote.appliedCoupon,
        orderId: id,
        redeemedAt: placedAt,
      });
    }

    return {
      order: publicOrder(order, store),
      replayed: false,
    };
  });
}

export async function listOrders(userId: string) {
  return mutateStore((store) =>
    store.orders
      .filter((order) => order.userId === userId)
      .sort((a, b) => b.placedAt.localeCompare(a.placedAt) || b.id.localeCompare(a.id))
      .map((order) => publicOrder(order, store)),
  );
}

export async function getOrder(userId: string, orderId: string) {
  return mutateStore((store) => {
    const order = store.orders.find((order) => order.id === orderId && order.userId === userId);
    if (!order) {
      throw new HttpError(404, 'ORDER_NOT_FOUND', 'This order could not be found.');
    }
    return publicOrder(order, store);
  });
}
