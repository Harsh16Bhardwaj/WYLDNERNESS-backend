import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { prisma } from '../../lib/prisma.js';
import { HttpError } from '../../utils/http-error.js';
import { addressInputSchema, addressSchema } from '../commerce/commerce.schema.js';

export const addressesRouter = Router();
addressesRouter.use(authenticate);
addressesRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

addressesRouter.get('/', async (req, res) => {
  const rows = await prisma.address.findMany({
    where: { userId: req.user!.id },
    orderBy: { id: 'asc' },
  });
  res.json({ data: rows.map((row) => addressSchema.parse(row)) });
});

addressesRouter.post('/', async (req, res) => {
  const input = addressInputSchema.parse(req.body);
  const userId = req.user!.id;

  const address = await prisma.$transaction(async (transaction) => {
    // Serialize address edits for this account, including the first/default address.
    await transaction.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const count = await transaction.address.count({ where: { userId } });
    if (count >= 20) {
      throw new HttpError(400, 'ADDRESS_LIMIT', 'Save at most 20 addresses.');
    }

    const isDefault = input.isDefault || count === 0;
    if (isDefault) {
      await transaction.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return transaction.address.create({
      data: { ...input, isDefault, id: randomUUID(), userId },
    });
  });

  res.status(201).json({ data: addressSchema.parse(address) });
});

addressesRouter.patch('/:id', async (req, res) => {
  const input = addressInputSchema.partial().parse(req.body);
  // Creation defaults must not erase optional fields omitted from a PATCH request.
  const suppliedFields = Object.entries(input).filter(([key]) => Object.hasOwn(req.body, key));
  const updates = Object.fromEntries(suppliedFields);
  const userId = req.user!.id;
  const id = z.uuid().parse(req.params.id);

  const address = await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const current = await transaction.address.findFirst({ where: { id, userId } });
    if (!current) {
      throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'This address could not be found.');
    }

    if (input.isDefault) {
      await transaction.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return transaction.address.update({ where: { id }, data: updates });
  });

  res.json({ data: addressSchema.parse(address) });
});

addressesRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const id = z.uuid().parse(req.params.id);

  await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const current = await transaction.address.findFirst({ where: { id, userId } });
    if (!current) {
      throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'This address could not be found.');
    }
    await transaction.address.delete({ where: { id } });

    if (current.isDefault) {
      const fallback = await transaction.address.findFirst({
        where: { userId },
        orderBy: { id: 'asc' },
      });

      if (fallback) {
        await transaction.address.update({
          where: { id: fallback.id },
          data: { isDefault: true },
        });
      }
    }
  });

  res.json({ data: { message: 'Address removed.' } });
});
