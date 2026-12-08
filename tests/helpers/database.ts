import { Prisma } from '@prisma/client';
import { prisma } from '../../src/lib/prisma.js';
import { json, userRecord, orderRecord, trackingRecord } from '../../src/lib/records.js';
import { storeSchema } from '../../src/repositories/runtime-import.schema.js';

export async function readDatabaseSnapshot() {
  const [
    users,
    sessions,
    passwordResets,
    recoveryRequests,
    addresses,
    orders,
    inventory,
    couponRedemptions,
    trackingRecords,
  ] = await Promise.all([
    prisma.user.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    prisma.session.findMany({ orderBy: { id: 'asc' } }),
    prisma.passwordReset.findMany({ orderBy: { id: 'asc' } }),
    prisma.recoveryRequest.findMany({ orderBy: { key: 'asc' } }),
    prisma.address.findMany({ orderBy: { id: 'asc' } }),
    prisma.order.findMany({ orderBy: { id: 'asc' } }),
    prisma.inventory.findMany({ orderBy: { variantId: 'asc' } }),
    prisma.couponRedemption.findMany({ orderBy: { orderId: 'asc' } }),
    prisma.trackingRecord.findMany({ orderBy: { trackingId: 'asc' } }),
  ]);

  return JSON.stringify({
    schemaVersion: 2,
    users: users.map(userRecord),
    sessions,
    passwordResets,
    recoveryRequests,
    addresses,
    orders: orders.map(orderRecord),
    inventory: Object.fromEntries(inventory.map((item) => [item.variantId, item.quantity])),
    couponRedemptions,
    trackingRecords: trackingRecords.map(trackingRecord),
  });
}

export async function restoreDatabaseSnapshot(snapshot: string) {
  const store = storeSchema.parse(JSON.parse(snapshot));

  await prisma.$transaction(
    async (tx) => {
      await tx.couponRedemption.deleteMany();
      await tx.trackingRecord.deleteMany();
      await tx.order.deleteMany();
      await tx.user.deleteMany();
      await tx.recoveryRequest.deleteMany();

      await tx.user.createMany({
        data: store.users.map((user) => ({
          ...user,
          preferences: user.preferences ? json(user.preferences) : Prisma.DbNull,
          createdAt: new Date(user.createdAt),
          updatedAt: new Date(user.updatedAt),
        })),
      });
      await tx.session.createMany({
        data: store.sessions.map((item) => ({ ...item, expiresAt: new Date(item.expiresAt) })),
      });
      await tx.passwordReset.createMany({
        data: store.passwordResets.map((item) => ({
          ...item,
          expiresAt: new Date(item.expiresAt),
          createdAt: new Date(item.createdAt),
        })),
      });
      await tx.recoveryRequest.createMany({
        data: store.recoveryRequests.map((item) => ({
          key: item.key,
          timestamps: json(item.timestamps),
        })),
      });
      await tx.address.createMany({ data: store.addresses });
      await tx.order.createMany({
        data: store.orders.map((item) => ({
          ...item,
          items: json(item.items),
          shippingAddress: json(item.shippingAddress),
          placedAt: new Date(item.placedAt),
        })),
      });
      await tx.trackingRecord.createMany({
        data: store.trackingRecords.map((item) => ({
          ...item,
          milestones: json(item.milestones),
          updatedAt: new Date(item.updatedAt),
          nextTransitionAt: item.nextTransitionAt ? new Date(item.nextTransitionAt) : null,
        })),
      });
      await tx.couponRedemption.createMany({
        data: store.couponRedemptions.map((item) => ({
          ...item,
          redeemedAt: new Date(item.redeemedAt),
        })),
      });

      // A single update resets stock from the seeded variant facts, without network calls per SKU.
      await tx.$executeRaw`UPDATE "Inventory" AS inventory SET quantity = (variant.data->>'availableStock')::integer FROM "Variant" AS variant WHERE variant.id = inventory."variantId"`;
    },
    { timeout: 60_000 },
  );
}

export async function resetDatabase() {
  await restoreDatabaseSnapshot(JSON.stringify({ schemaVersion: 2, users: [], sessions: [] }));
}
