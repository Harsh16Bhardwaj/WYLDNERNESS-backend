import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';
import type { AuthStore } from '../../repositories/auth.repository.js';
import { getAllVariants, getProductById } from '../catalogue/catalogue.repository.js';
import { getDiscountPercent, getLaunchPrice } from '../catalogue/pricing.js';
import type { CartRequest } from '../commerce/commerce.schema.js';
import type { CartIssue, CartQuote, QuoteItem } from '../commerce/commerce.types.js';
import { evaluateCoupon } from '../coupons/coupons.service.js';

export const deliveryRule = {
  freeFromMinor: 500000,
  chargeMinor: 9900,
};

function signature(quote: CartQuote, userId: string | undefined, expiresAt: string) {
  const approved = {
    userId: userId ?? null,
    items: quote.items
      .map((item) => [
        item.variantId,
        item.quantity,
        item.unitPriceMinor,
        item.originalUnitPriceMinor,
      ])
      .sort(),
    coupon: quote.appliedCoupon,
    originalTotalMinor: quote.originalTotalMinor,
    subtotalMinor: quote.subtotalMinor,
    couponSavingsMinor: quote.couponSavingsMinor,
    deliveryChargeMinor: quote.deliveryChargeMinor,
    payable: quote.payableMinor,
    expiresAt,
  };

  return createHmac('sha256', env.JWT_SECRET)
    .update(`cart-quote:${JSON.stringify(approved)}`)
    .digest('hex');
}

export function buildCartQuote(
  input: CartRequest,
  store: AuthStore,
  inventory: Record<string, number>,
  userId?: string,
): CartQuote {
  const items: QuoteItem[] = [];
  const issues: CartIssue[] = [];
  const seen = new Set<string>();

  for (const line of input.items) {
    if (seen.has(line.variantId)) {
      issues.push({
        variantId: line.variantId,
        code: 'DUPLICATE_VARIANT',
        message: 'Combine quantities into one line for this variant.',
      });
      continue;
    }

    seen.add(line.variantId);
    const variant = getAllVariants().find((variant) => variant.id === line.variantId);
    const product = variant && getProductById(variant.productId);

    if (!variant || !product || product.status !== 'active') {
      issues.push({
        variantId: line.variantId,
        code: 'UNAVAILABLE_PRODUCT',
        message: 'This product is no longer available. Remove it to continue.',
      });
      continue;
    }

    const stock = inventory[variant.id] ?? 0;
    const maximum = Math.min(stock, variant.maxOrderQuantity);
    const price = getLaunchPrice(variant.priceMinor, getDiscountPercent(product.id));

    if (line.quantity > maximum) {
      issues.push({
        variantId: variant.id,
        code: stock === 0 ? 'SOLD_OUT' : 'QUANTITY_LIMIT',
        message:
          stock === 0
            ? 'This variant is sold out. Remove it to continue.'
            : `Only ${maximum} can be purchased. Please change the quantity.`,
      });
    }

    items.push({
      productId: product.id,
      variantId: variant.id,
      sku: variant.sku,
      slug: product.slug,
      name: product.name,
      color: variant.options.color,
      size: variant.options.size,
      imageUrl: variant.primaryImageUrl,
      quantity: line.quantity,
      originalUnitPriceMinor: price.compareAtPriceMinor,
      unitPriceMinor: price.priceMinor,
      availableStock: stock,
      maxOrderQuantity: maximum,
      collectionGroup: product.collectionGroup,
    });
  }

  if (!input.items.length) {
    issues.push({
      code: 'EMPTY_CART',
      message: 'Add some gear before checkout.',
    });
  }

  const originalTotalMinor = items.reduce(
    (sum, item) => sum + item.originalUnitPriceMinor * item.quantity,
    0,
  );
  const subtotalMinor = items.reduce((sum, item) => sum + item.unitPriceMinor * item.quantity, 0);
  const offer = input.couponCode ? evaluateCoupon(input.couponCode, items, store, userId) : null;

  if (offer && !offer.eligible) {
    issues.push({
      code: 'COUPON_INELIGIBLE',
      message: offer.reason ?? 'This offer cannot be applied.',
    });
  }

  const couponSavingsMinor = offer?.eligible ? offer.savingsMinor : 0;
  const deliveryChargeMinor =
    subtotalMinor === 0 || subtotalMinor >= deliveryRule.freeFromMinor
      ? 0
      : deliveryRule.chargeMinor;
  const productSavingsMinor = originalTotalMinor - subtotalMinor;
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const quote: CartQuote = {
    items,
    originalTotalMinor,
    subtotalMinor,
    productSavingsMinor,
    couponSavingsMinor,
    deliveryChargeMinor,
    totalSavingsMinor: productSavingsMinor + couponSavingsMinor,
    payableMinor: subtotalMinor - couponSavingsMinor + deliveryChargeMinor,
    appliedCoupon: offer?.eligible ? offer.code : null,
    issues,
    canCheckout: issues.length === 0,
    quoteToken: '',
    expiresAt,
  };

  if (!Number.isSafeInteger(quote.payableMinor) || !Number.isSafeInteger(originalTotalMinor)) {
    throw new HttpError(400, 'INVALID_TOTAL', 'This bag total is too large.');
  }

  quote.quoteToken = `${Date.parse(expiresAt)}.${signature(quote, userId, expiresAt)}`;
  return quote;
}

export function verifyApprovedQuote(quote: CartQuote, token: string, userId: string) {
  const [expiry, supplied] = token.split('.');
  const expires = Number(expiry);
  if (
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + 5 * 60_000 ||
    !supplied ||
    !/^[a-f0-9]{64}$/.test(supplied)
  ) {
    return false;
  }

  const expected = signature(quote, userId, new Date(expires).toISOString());
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}
