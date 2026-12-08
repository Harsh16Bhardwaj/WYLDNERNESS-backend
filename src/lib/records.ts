import { Prisma, type User, type Order, type TrackingRecord } from '@prisma/client';
import type { UserRecord, UserPreferences } from '../modules/auth/auth.types.js';
import { orderSchema, trackingSchema } from '../modules/commerce/commerce.schema.js';

// JSON columns keep catalogue details and purchase snapshots in their original shape.
export function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function userRecord(user: User): UserRecord {
  return {
    ...user,
    preferences: user.preferences as UserPreferences | null,
    onboardingStatus: user.onboardingStatus as UserRecord['onboardingStatus'],
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function orderRecord(order: Order) {
  return orderSchema.parse({ ...order, placedAt: order.placedAt.toISOString() });
}

export function trackingRecord(record: TrackingRecord) {
  return trackingSchema.parse({
    ...record,
    nextTransitionAt: record.nextTransitionAt?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
  });
}
