import { prisma } from '../../lib/prisma.js';
import { getAllVariants } from './catalogue.repository.js';
import { HttpError } from '../../utils/http-error.js';

export async function getCurrentInventory(): Promise<Record<string, number>> {
  const rows = await prisma.inventory.findMany();
  if (rows.length !== getAllVariants().length) {
    throw new HttpError(500, 'INVENTORY_ERROR', 'Inventory is temporarily unavailable.');
  }

  return Object.fromEntries(rows.map((row) => [row.variantId, row.quantity]));
}
