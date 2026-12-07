import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import type { UserRecord, SessionRecord } from '../modules/auth/auth.types.js';
import { commerceFields, trackingStatuses } from '../modules/commerce/commerce.schema.js';
import { getAllVariants } from '../modules/catalogue/catalogue.repository.js';

// Disk validation checks shape; incoming preferences also validate catalogue values.
const storedPreferencesSchema = z.object({
  activities: z.array(z.string()),
  seasons: z.array(z.string()),
  conditions: z.array(z.string()),
  tripDuration: z.array(z.string()),
  collectionGroups: z.array(z.string()),
  experienceLevel: z.enum(['beginner', 'occasional', 'regular', 'experienced']).nullable(),
});

const userSchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  name: z.string(),
  email: z.email(),
  passwordHash: z.string().nullable(),
  googleId: z.string().nullable(),
  preferences: storedPreferencesSchema.nullable(),
  onboardingStatus: z.enum(['pending', 'completed', 'skipped']),
  tokenVersion: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const storeSchema = z.object({
  ...commerceFields,
  schemaVersion: z.literal(2),
  users: z.array(userSchema),
  sessions: z.array(
    z.object({
      id: z.uuid(),
      userId: z.uuid(),
      expiresAt: z.iso.datetime(),
    }),
  ),
  passwordResets: z
    .array(
      z.object({
        id: z.uuid(),
        userId: z.uuid(),
        codeHash: z.string().regex(/^[a-f0-9]{64}$/),
        expiresAt: z.iso.datetime(),
        attempts: z.number().int().min(0).max(5),
        createdAt: z.iso.datetime(),
      }),
    )
    .default([]),
  recoveryRequests: z
    .array(
      z.object({
        key: z.string().regex(/^[a-f0-9]{64}$/),
        timestamps: z.array(z.number().int().nonnegative()),
      }),
    )
    .default([]),
});

export type AuthStore = z.infer<typeof storeSchema>;

// Relationships are ordinary business checks, kept separate from Zod's field definitions.
function validateStoreReferences(store: AuthStore) {
  const userIds = new Set(store.users.map((user) => user.id));
  const duplicateUsers =
    userIds.size !== store.users.length ||
    new Set(store.users.map((user) => user.email)).size !== store.users.length;
  const invalidSessions =
    new Set(store.sessions.map((session) => session.id)).size !== store.sessions.length ||
    store.sessions.some((session) => !userIds.has(session.userId));
  const invalidResets =
    store.passwordResets.some((reset) => !userIds.has(reset.userId)) ||
    new Set(store.passwordResets.map((reset) => reset.userId)).size !== store.passwordResets.length;
  const duplicateRecoveryHistories =
    new Set(store.recoveryRequests.map((history) => history.key)).size !==
    store.recoveryRequests.length;

  if (duplicateUsers || invalidSessions || invalidResets || duplicateRecoveryHistories) {
    throw new Error('Invalid account/session references.');
  }

  const orderIds = new Set(store.orders.map((order) => order.id));
  const trackingIds = new Set(store.trackingRecords.map((record) => record.trackingId));
  const addressIds = new Set(store.addresses.map((address) => address.id));
  const purchaseKeys = new Set(
    store.orders.map((order) => `${order.userId}:${order.idempotencyKey}`),
  );

  if (
    orderIds.size !== store.orders.length ||
    trackingIds.size !== store.trackingRecords.length ||
    addressIds.size !== store.addresses.length ||
    purchaseKeys.size !== store.orders.length ||
    store.addresses.some((address) => !userIds.has(address.userId)) ||
    store.orders.some(
      (order) =>
        !userIds.has(order.userId) ||
        order.shippingAddress.userId !== order.userId ||
        !trackingIds.has(order.trackingId),
    ) ||
    store.couponRedemptions.some(
      (redemption) =>
        !store.orders.some(
          (order) =>
            order.id === redemption.orderId &&
            order.userId === redemption.userId &&
            order.couponCode === redemption.code,
        ),
    )
  ) {
    throw new Error('Invalid commerce references.');
  }

  for (const record of store.trackingRecords) {
    if (
      !store.orders.some(
        (order) => order.id === record.orderId && order.trackingId === record.trackingId,
      ) ||
      record.status !== trackingStatuses[record.currentStage] ||
      record.milestones.length !== record.currentStage + 1 ||
      record.milestones.some((milestone, index) => milestone.status !== trackingStatuses[index]) ||
      (record.currentStage === 4) !== (record.nextTransitionAt === null)
    ) {
      throw new Error('Invalid tracking progression.');
    }
  }

  if (store.inventory) {
    const variants = getAllVariants();
    if (
      Object.keys(store.inventory).length !== variants.length ||
      variants.some((variant) => store.inventory?.[variant.id] === undefined)
    ) {
      throw new Error('Invalid inventory references.');
    }
  }
}

const filePath = path.resolve(env.DATA_DIR, 'auth.json');

let writeQueue: Promise<unknown> = Promise.resolve();

export async function readStore(): Promise<AuthStore> {
  if (process.env.VERCEL) {
    throw new HttpError(
      503,
      'STORAGE_NOT_CONFIGURED',
      'Persistent account storage is not configured for this deployment.',
    );
  }
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'));

    // Deliberate v1 migration preserves existing accounts, hashes, IDs and sessions.
    if (raw.schemaVersion === 1 && Array.isArray(raw.users)) {
      raw.users = raw.users.map((user: { name: string; createdAt: string }) => {
        const [firstName = '', ...rest] = user.name.split(' ');
        return {
          ...user,
          firstName,
          lastName: rest.join(' '),
          preferences: null,
          onboardingStatus: 'pending',
          googleId: null,
          tokenVersion: 0,
          updatedAt: user.createdAt,
        };
      });
      raw.schemaVersion = 2;
    }

    const store = storeSchema.parse(raw);
    validateStoreReferences(store);
    return store;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return storeSchema.parse({
        schemaVersion: 2,
        users: [],
        sessions: [],
        passwordResets: [],
        recoveryRequests: [],
      });
    }
    throw new HttpError(500, 'STORAGE_ERROR', 'Account storage could not be read.');
  }
}

async function writeStore(store: AuthStore) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;

  // Replace the live file only after the complete new contents are written and flushed.
  try {
    const file = await open(temporaryPath, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(store), 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }

    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch((error) => {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    });
  }
}

export function mutateStore<T>(mutation: (store: AuthStore) => T | Promise<T>): Promise<T> {
  // Finish each read/change/write before starting the next to prevent lost updates.
  const operation = writeQueue.then(async () => {
    const store = await readStore();
    const result = await mutation(store);
    await writeStore(store);
    return result;
  });
  // A rejected write must not block every later operation.
  writeQueue = operation.catch(() => undefined);
  return operation;
}

export async function findUserByEmail(email: string) {
  const store = await readStore();
  return store.users.find((user) => user.email === email);
}

export function createUserWithSession(user: UserRecord, session: SessionRecord) {
  return mutateStore((store) => {
    if (store.users.some((existing) => existing.email === user.email)) {
      throw new HttpError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'An account with this email already exists.',
        { email: 'This email is already registered.' },
      );
    }
    store.users.push(user);
    store.sessions.push(session);
    return user;
  });
}

export function createSession(session: SessionRecord, tokenVersion: number) {
  return mutateStore((store) => {
    if (
      !store.users.some((user) => user.id === session.userId && user.tokenVersion === tokenVersion)
    ) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Your session changed. Please sign in again.');
    }
    store.sessions = store.sessions.filter(
      (existing) => Date.parse(existing.expiresAt) > Date.now(),
    );
    store.sessions.push(session);
  });
}

export async function findSessionUser(sessionId: string, userId: string, version: number) {
  const store = await readStore();
  const session = store.sessions.find(
    (item) =>
      item.id === sessionId && item.userId === userId && Date.parse(item.expiresAt) > Date.now(),
  );
  return session
    ? store.users.find((user) => user.id === userId && user.tokenVersion === version)
    : undefined;
}

export function deleteSession(sessionId: string) {
  return mutateStore((store) => {
    store.sessions = store.sessions.filter((session) => session.id !== sessionId);
  });
}
