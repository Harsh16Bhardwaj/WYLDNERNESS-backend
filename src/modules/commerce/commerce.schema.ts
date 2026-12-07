import { z } from 'zod';

const text = z.string().trim().min(1, 'This field is required.').max(160);
const money = z.number().int().nonnegative().safe();

export const addressInputSchema = z
  .object({
    label: z.enum(['home', 'work', 'other']),
    fullName: text,
    phone: z
      .string()
      .trim()
      .transform((value) => value.replace(/[\s()+-]/g, '').replace(/^91(?=\d{10}$)/, ''))
      .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid Indian mobile number.')),
    addressLine1: text,
    addressLine2: z.string().trim().max(160).default(''),
    landmark: z.string().trim().max(160).default(''),
    city: text,
    state: text,
    postalCode: z
      .string()
      .trim()
      .regex(/^[1-9]\d{5}$/, 'Enter a six-digit Indian PIN code.'),
    country: z.literal('IN'),
    isDefault: z.boolean(),
  })
  .strict();

export const addressSchema = addressInputSchema.extend({
  id: z.uuid(),
  userId: z.uuid(),
});
export type AddressInput = z.infer<typeof addressInputSchema>;
export type Address = z.infer<typeof addressSchema>;

export const cartRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            variantId: z.string().min(1).max(100),
            quantity: z.number().int().min(1).max(999),
          })
          .strict(),
      )
      .max(100),
    couponCode: z.string().trim().toUpperCase().min(1).max(40).optional(),
  })
  .strict();

export type CartRequest = z.infer<typeof cartRequestSchema>;

export const orderRequestSchema = cartRequestSchema.extend({
  addressId: z.uuid(),
  paymentMethod: z.literal('cod'),
  idempotencyKey: z.uuid(),
  quoteToken: z.string().min(1).max(300),
});
export type OrderRequest = z.infer<typeof orderRequestSchema>;

export const orderItemSchema = z.object({
  productId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  slug: z.string(),
  name: z.string(),
  color: z.string(),
  size: z.string(),
  imageUrl: z.string(),
  quantity: z.number().int().positive(),
  originalUnitPriceMinor: money,
  unitPriceMinor: money,
});
export type OrderItem = z.infer<typeof orderItemSchema>;

export const trackingStatuses = [
  'maharashtra_distributor',
  'delhi_transit',
  'delhi_distributor',
  'out_for_delivery',
  'delivered',
] as const;

export const trackingSchema = z.object({
  trackingId: z.string(),
  orderId: z.string(),
  currentStage: z.number().int().min(0).max(4),
  status: z.enum(trackingStatuses),
  nextTransitionAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  milestones: z
    .array(
      z.object({
        status: z.enum(trackingStatuses),
        reachedAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(5),
});
export type TrackingRecord = z.infer<typeof trackingSchema>;

export const orderSchema = z.object({
  id: z.string(),
  trackingId: z.string(),
  userId: z.uuid(),
  items: z.array(orderItemSchema).min(1),
  shippingAddress: addressSchema,
  originalTotalMinor: money,
  subtotalMinor: money,
  productSavingsMinor: money,
  couponSavingsMinor: money,
  deliveryChargeMinor: money,
  totalSavingsMinor: money,
  payableMinor: money,
  couponCode: z.string().nullable(),
  paymentMethod: z.literal('cod'),
  paymentStatus: z.literal('pending'),
  idempotencyKey: z.uuid(),
  requestFingerprint: z.string(),
  placedAt: z.iso.datetime(),
});
export type Order = z.infer<typeof orderSchema>;

// Additive defaults migrate existing auth files without replacing accounts or sessions.
export const commerceFields = {
  addresses: z.array(addressSchema).default([]),
  orders: z.array(orderSchema).default([]),
  inventory: z.record(z.string(), z.number().int().nonnegative().safe()).optional(),
  couponRedemptions: z
    .array(
      z.object({
        userId: z.uuid(),
        code: z.string(),
        orderId: z.string(),
        redeemedAt: z.iso.datetime(),
      }),
    )
    .default([]),
  trackingRecords: z.array(trackingSchema).default([]),
};
