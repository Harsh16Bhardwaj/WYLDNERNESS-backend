import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { authenticate } from '../../middleware/authenticate.js';
import { mutateStore, readStore } from '../../repositories/auth.repository.js';
import { HttpError } from '../../utils/http-error.js';
import { addressInputSchema } from '../commerce/commerce.schema.js';

export const addressesRouter = Router();
addressesRouter.use(authenticate);
addressesRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

addressesRouter.get('/', async (req, res) => {
  const store = await readStore();
  res.json({ data: store.addresses.filter((address) => address.userId === req.user!.id) });
});

addressesRouter.post('/', async (req, res) => {
  const input = addressInputSchema.parse(req.body);
  const address = await mutateStore((store) => {
    const own = store.addresses.filter((address) => address.userId === req.user!.id);
    if (own.length >= 20) {
      throw new HttpError(400, 'ADDRESS_LIMIT', 'Save at most 20 addresses.');
    }
    const isDefault = input.isDefault || own.length === 0;
    if (isDefault) {
      own.forEach((address) => {
        address.isDefault = false;
      });
    }
    const created = {
      ...input,
      isDefault,
      id: randomUUID(),
      userId: req.user!.id,
    };
    store.addresses.push(created);
    return created;
  });
  res.status(201).json({ data: address });
});

addressesRouter.patch('/:id', async (req, res) => {
  const input = addressInputSchema.partial().parse(req.body);
  // Zod defaults help creation; PATCH changes only fields actually supplied.
  const updates = Object.fromEntries(
    Object.entries(input).filter(([key]) => Object.hasOwn(req.body, key)),
  );
  const address = await mutateStore((store) => {
    const current = store.addresses.find(
      (address) => address.id === req.params.id && address.userId === req.user!.id,
    );
    if (!current) {
      throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'This address could not be found.');
    }
    if (input.isDefault) {
      store.addresses
        .filter((address) => address.userId === req.user!.id)
        .forEach((address) => {
          address.isDefault = false;
        });
    }
    Object.assign(current, updates);
    return current;
  });
  res.json({ data: address });
});

addressesRouter.delete('/:id', async (req, res) => {
  await mutateStore((store) => {
    const current = store.addresses.find(
      (address) => address.id === req.params.id && address.userId === req.user!.id,
    );
    if (!current) {
      throw new HttpError(404, 'ADDRESS_NOT_FOUND', 'This address could not be found.');
    }
    store.addresses = store.addresses.filter((address) => address.id !== current.id);
    if (current.isDefault) {
      const fallback = store.addresses.find((address) => address.userId === req.user!.id);
      if (fallback) {
        fallback.isDefault = true;
      }
    }
  });
  res.json({ data: { message: 'Address removed.' } });
});
