import type { Prisma } from '@prisma/client';
import { coupons } from './coupons.repository.js';
import type { QuoteItem } from '../commerce/commerce.types.js';

export interface CouponHistory {
  orders: { userId: string }[];
  couponRedemptions: { code: string; userId: string }[];
}

export async function getCouponHistory(
  db: Prisma.TransactionClient,
  userId?: string,
): Promise<CouponHistory> {
  let orders: { userId: string }[] = [];

  if (userId) {
    orders = await db.order.findMany({
      where: { userId },
      select: { userId: true },
    });
  }

  // Total-use limits need all redemptions; account limits are filtered below.
  const couponRedemptions = await db.couponRedemption.findMany({
    select: { code: true, userId: true },
  });

  return { orders, couponRedemptions };
}

export function evaluateCoupon(
  code: string,
  items: QuoteItem[],
  history: CouponHistory,
  userId?: string,
) {
  const coupon = coupons.find((coupon) => coupon.code === code);
  let reason: string | null = null;
  let savingsMinor = 0;

  if (!coupon) {
    return {
      coupon: null,
      code,
      eligible: false,
      savingsMinor,
      reason: 'This coupon does not exist.',
    };
  }

  const eligibleItems = items.filter(
    (item) =>
      !coupon.collectionGroups.length ||
      coupon.collectionGroups.includes(item.collectionGroup as 'wear' | 'carry' | 'dwell'),
  );
  const eligibleSubtotal = eligibleItems.reduce(
    (sum, item) => sum + item.unitPriceMinor * item.quantity,
    0,
  );
  const uses = history.couponRedemptions.filter((redemption) => redemption.code === code);
  const userUses = uses.filter((redemption) => redemption.userId === userId);
  const returning = history.orders.some((order) => order.userId === userId);
  const now = Date.now();

  if (!coupon.active) {
    reason = 'This offer is inactive.';
  } else if (now < Date.parse(coupon.startsAt)) {
    reason = 'This offer has not started.';
  } else if (now >= Date.parse(coupon.expiresAt)) {
    reason = 'This offer has expired.';
  } else if (!eligibleItems.length) {
    reason = 'Add products from the eligible collection.';
  } else if (eligibleSubtotal < coupon.minSubtotalMinor) {
    const remainingRupees = (coupon.minSubtotalMinor - eligibleSubtotal) / 100;
    reason = `Add ₹${remainingRupees.toLocaleString('en-IN')} more eligible merchandise.`;
  } else if (!userId && (coupon.customerType !== 'all' || coupon.maxUsesPerUser !== null)) {
    reason = 'Sign in to check your account eligibility.';
  } else if (coupon.customerType === 'new' && returning) {
    reason = 'For your first purchase only.';
  } else if (coupon.customerType === 'returning' && !returning) {
    reason = 'Available after your first purchase.';
  } else if (coupon.maxUsesPerUser !== null && userUses.length >= coupon.maxUsesPerUser) {
    reason = 'You have used this offer already.';
  } else if (coupon.totalUsageLimit !== null && uses.length >= coupon.totalUsageLimit) {
    reason = 'This offer has reached its usage limit.';
  }

  if (!reason) {
    const discount =
      coupon.discountType === 'fixed'
        ? coupon.discountValue
        : Math.round((eligibleSubtotal * coupon.discountValue) / 100);
    savingsMinor = Math.min(discount, coupon.maxDiscountMinor ?? Infinity, eligibleSubtotal);
  }

  return {
    coupon,
    code,
    eligible: !reason,
    savingsMinor,
    reason,
  };
}

export function availableCoupons(items: QuoteItem[], history: CouponHistory, userId?: string) {
  const offers = coupons.map((coupon) => evaluateCoupon(coupon.code, items, history, userId));
  const best = offers
    .filter((offer) => offer.eligible && offer.savingsMinor > 0)
    .sort((a, b) => b.savingsMinor - a.savingsMinor || a.code.localeCompare(b.code))[0];

  return {
    offers,
    recommendedCode: best?.code ?? null,
  };
}
