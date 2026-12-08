import { prisma } from '../../lib/prisma.js';
import { z } from 'zod';

const couponSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  description: z.string(),
  discountType: z.enum(['percentage', 'fixed']),
  discountValue: z.number().int().positive(),
  minSubtotalMinor: z.number().int().nonnegative(),
  maxDiscountMinor: z.number().int().positive().nullable(),
  startsAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  customerType: z.enum(['all', 'new', 'returning']),
  collectionGroups: z.array(z.enum(['wear', 'carry', 'dwell'])),
  maxUsesPerUser: z.number().int().positive().nullable(),
  totalUsageLimit: z.number().int().positive().nullable(),
  active: z.boolean(),
});

export type Coupon = z.infer<typeof couponSchema>;
export const coupons = z
  .array(couponSchema)
  .parse((await prisma.coupon.findMany({ orderBy: { id: 'asc' } })).map((row) => row.data));

if (new Set(coupons.map((coupon) => coupon.code)).size !== coupons.length) {
  throw new Error('Duplicate coupon codes.');
}
