import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';
import { getAllVariants } from './catalogue.repository.js';
import { readStore } from '../../repositories/auth.repository.js';

const snapshotSchema = z.object({
  schemaVersion: z.literal(1),
  inventory: z.record(z.string(), z.number().int().nonnegative()),
});

// A legacy snapshot is used only until the first atomic purchase initializes inventory.
export async function readInitialInventory(): Promise<Record<string, number>> {
  const baseline = Object.fromEntries(getAllVariants().map((v) => [v.id, v.availableStock]));
  try {
    const snapshot = snapshotSchema.parse(
      JSON.parse(await readFile(path.resolve(env.DATA_DIR, 'inventory.json'), 'utf8')),
    );
    const keys = Object.keys(snapshot.inventory);
    if (keys.length !== getAllVariants().length || keys.some((id) => !(id in baseline))) {
      throw new Error('Invalid inventory IDs');
    }
    return snapshot.inventory;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return baseline;
    }
    throw new HttpError(500, 'INVENTORY_ERROR', 'Inventory is temporarily unavailable.');
  }
}

export async function getCurrentInventory(): Promise<Record<string, number>> {
  const store = await readStore();
  return store.inventory ?? readInitialInventory();
}
