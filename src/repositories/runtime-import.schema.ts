import { z } from 'zod';
import { commerceFields } from '../modules/commerce/commerce.schema.js';

// Only the one-time importer reads the old local JSON shape.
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

export const storeSchema = z.object({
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
