import { createHash } from 'node:crypto';
import { prisma } from '../../lib/prisma.js';
import { json, orderRecord } from '../../lib/records.js';
import { HttpError } from '../../utils/http-error.js';
import { buildCartQuote, verifyApprovedQuote } from '../cart/cart.service.js';
import { getCouponHistory } from '../coupons/coupons.service.js';
import { initialTracking, publicOrder } from '../tracking/tracking.service.js';
import type { OrderRequest } from '../commerce/commerce.schema.js';
import type { UserRecord } from '../auth/auth.types.js';

export async function createOrder(input: OrderRequest, user: UserRecord) {
  const purchaseDetails = {
    items: [...input.items].sort((a, b) => a.variantId.localeCompare(b.variantId)),
    addressId: input.addressId,
    couponCode: input.couponCode ?? null,
    paymentMethod: input.paymentMethod,
  };
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(purchaseDetails))
    .digest('hex');

  return prisma.$transaction(async (transaction) => {
    // One database checkout lock replaces the old process-only file write queue.
    // Purchases across server instances check stock/coupon limits in the same order.
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(873210)`;
    const current = await transaction.user.updateMany({
      where: { id: user.id, tokenVersion: user.tokenVersion },
      data: { tokenVersion: { increment: 0 } },
    });

    if (!current.count) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Your session changed. Sign in again.');
    }

    const existing = await transaction.order.findUnique({
      where: {
        userId_idempotencyKey: { userId: user.id, idempotencyKey: input.idempotencyKey },
      },
    });

    if (existing) {
      if (existing.requestFingerprint !== fingerprint) {
        throw new HttpError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This purchase key was already used for a different request.',
        );
      }

      return { order: await publicOrder(orderRecord(existing), transaction), replayed: true };
    }

    const address = await transaction.address.findFirst({
      where: { id: input.addressId, userId: user.id },
    });

    if (!address) {
      throw new HttpError(
        404,
        'ADDRESS_NOT_FOUND',
        'Choose one of your saved delivery addresses.',
      );
    }

    const stock = await transaction.inventory.findMany();
    const inventory = Object.fromEntries(stock.map((item) => [item.variantId, item.quantity]));
    const couponHistory = await getCouponHistory(transaction, user.id);
    const quote = buildCartQuote(input, couponHistory, inventory, user.id);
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

    const number = String((await transaction.order.count()) + 1).padStart(6, '0');
    const id = `WYLD-ORD-${number}`;
    const trackingId = `WYLD-TRK-${number}`;
    const now = Date.now();
    // Save purchase facts, not the live stock/limits used while quoting the bag.
    const items = quote.items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      sku: item.sku,
      slug: item.slug,
      name: item.name,
      color: item.color,
      size: item.size,
      imageUrl: item.imageUrl,
      quantity: item.quantity,
      originalUnitPriceMinor: item.originalUnitPriceMinor,
      unitPriceMinor: item.unitPriceMinor,
    }));

    // Stock changes and all purchase records roll back together on any failure.
    for (const item of items) {
      const changed = await transaction.inventory.updateMany({
        where: { variantId: item.variantId, quantity: { gte: item.quantity } },
        data: { quantity: { decrement: item.quantity } },
      });

      if (!changed.count) {
        throw new HttpError(
          409,
          'CART_CHANGED',
          'Stock changed. Review your bag and try again.',
        );
      }
    }

    const order = await transaction.order.create({
      data: {
        id,
        trackingId,
        userId: user.id,
        items: json(items),
        shippingAddress: json(address),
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
        placedAt: new Date(now),
      },
    });

    const tracking = initialTracking(id, trackingId, now);
    await transaction.trackingRecord.create({
      data: {
        ...tracking,
        milestones: json(tracking.milestones),
        nextTransitionAt: new Date(tracking.nextTransitionAt!),
        updatedAt: new Date(tracking.updatedAt),
      },
    });

    if (quote.appliedCoupon) {
      await transaction.couponRedemption.create({
        data: {
          userId: user.id,
          code: quote.appliedCoupon,
          orderId: id,
          redeemedAt: new Date(now),
        },
      });
    }

    return { order: await publicOrder(orderRecord(order), transaction), replayed: false };
  });
}

export async function listOrders(userId: string) {
  const rows = await prisma.order.findMany({
    where: { userId },
    orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
  });
  const orders = [];
  for (const row of rows) {
    orders.push(await getOrder(userId, row.id));
  }

  return orders;
}

export async function getOrder(userId: string, orderId: string) {
  return prisma.$transaction(async (transaction) => {
    const order = await transaction.order.findFirst({ where: { id: orderId, userId } });
    if (!order) {
      throw new HttpError(404, 'ORDER_NOT_FOUND', 'This order could not be found.');
    }

    return publicOrder(orderRecord(order), transaction);
  });
}
