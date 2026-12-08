import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { json } from '../src/lib/records.js';
import { storeSchema } from '../src/repositories/runtime-import.schema.js';

async function importRuntime() {
  if (await prisma.catalogMetadata.findUnique({ where: { id: 'runtime-import' } })) {
    console.log('Local runtime was already imported. Nothing changed.');
    return;
  }

  const directory = path.resolve(process.env.DATA_DIR || 'data/runtime');
  let source: string;
  try {
    source = await readFile(path.join(directory, 'auth.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      console.log('No local runtime file to import. Seeded database is ready.');
      return;
    }
    throw error;
  }

  const store = storeSchema.parse(JSON.parse(source));
  let inventory = store.inventory;
  if (!inventory) {
    try {
      const legacy = JSON.parse(
        await readFile(path.join(directory, 'inventory.json'), 'utf8'),
      );
      inventory = storeSchema.shape.inventory.parse(legacy.inventory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  await prisma.$transaction(
    async (transaction) => {
      // Refuse a merge into live private data. This is a one-time import, never a reset.
      if ((await transaction.user.count()) || (await transaction.order.count())) {
        throw new Error('Database already contains private records. Import stopped.');
      }

      await transaction.user.createMany({
        data: store.users.map((user) => ({
          ...user,
          preferences: user.preferences ? json(user.preferences) : Prisma.DbNull,
          createdAt: new Date(user.createdAt),
          updatedAt: new Date(user.updatedAt),
        })),
      });
      await transaction.session.createMany({
        data: store.sessions.map((item) => ({ ...item, expiresAt: new Date(item.expiresAt) })),
      });
      await transaction.passwordReset.createMany({
        data: store.passwordResets.map((item) => ({
          ...item,
          expiresAt: new Date(item.expiresAt),
          createdAt: new Date(item.createdAt),
        })),
      });
      await transaction.recoveryRequest.createMany({
        data: store.recoveryRequests.map((item) => ({
          key: item.key,
          timestamps: json(item.timestamps),
        })),
      });
      await transaction.address.createMany({ data: store.addresses });
      await transaction.order.createMany({
        data: store.orders.map((item) => ({
          ...item,
          items: json(item.items),
          shippingAddress: json(item.shippingAddress),
          placedAt: new Date(item.placedAt),
        })),
      });
      await transaction.trackingRecord.createMany({
        data: store.trackingRecords.map((item) => ({
          ...item,
          milestones: json(item.milestones),
          updatedAt: new Date(item.updatedAt),
          nextTransitionAt: item.nextTransitionAt ? new Date(item.nextTransitionAt) : null,
        })),
      });
      await transaction.couponRedemption.createMany({
        data: store.couponRedemptions.map((item) => ({
          ...item,
          redeemedAt: new Date(item.redeemedAt),
        })),
      });

      if (inventory) {
        for (const [variantId, quantity] of Object.entries(inventory)) {
          await transaction.inventory.update({ where: { variantId }, data: { quantity } });
        }
      }

      await transaction.catalogMetadata.create({
        data: {
          id: 'runtime-import',
          data: {
            importedAt: new Date().toISOString(),
            users: store.users.length,
            orders: store.orders.length,
          },
        },
      });
    },
    { timeout: 120_000 },
  );

  console.log(
    `Imported ${store.users.length} users, ${store.addresses.length} addresses and ${store.orders.length} orders. IDs and password hashes preserved; local files unchanged.`,
  );
}

try {
  await importRuntime();
} catch (error) {
  console.error(
    'Runtime import failed:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
