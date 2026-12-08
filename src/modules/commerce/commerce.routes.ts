import { Router } from 'express';
import { z } from 'zod';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate.js';
import { prisma } from '../../lib/prisma.js';
import { cartRequestSchema, orderRequestSchema } from './commerce.schema.js';
import { getCurrentInventory } from '../catalogue/inventory.js';
import { buildCartQuote } from '../cart/cart.service.js';
import {
  availableCoupons,
  evaluateCoupon,
  getCouponHistory,
} from '../coupons/coupons.service.js';
import { createOrder, listOrders, getOrder } from '../orders/orders.service.js';
import { getTracking } from '../tracking/tracking.service.js';

export const commerceRouter = Router();
commerceRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

commerceRouter.post('/cart/quote', optionalAuthenticate, async (req, res) => {
  const input = cartRequestSchema.parse(req.body);
  const couponHistory = await getCouponHistory(prisma, req.user?.id);
  const inventory = await getCurrentInventory();
  res.json({ data: buildCartQuote(input, couponHistory, inventory, req.user?.id) });
});

commerceRouter.post('/coupons/available', optionalAuthenticate, async (req, res) => {
  const input = cartRequestSchema.parse(req.body);
  const couponHistory = await getCouponHistory(prisma, req.user?.id);
  const quote = buildCartQuote(
    { items: input.items },
    couponHistory,
    await getCurrentInventory(),
    req.user?.id,
  );
  res.json({
    data: {
      ...availableCoupons(quote.items, couponHistory, req.user?.id),
      cartIssues: quote.issues,
    },
  });
});

commerceRouter.post('/coupons/validate', optionalAuthenticate, async (req, res) => {
  const input = cartRequestSchema
    .extend({ couponCode: z.string().trim().toUpperCase().min(1).max(40) })
    .parse(req.body);
  const couponHistory = await getCouponHistory(prisma, req.user?.id);
  const quote = buildCartQuote(
    { items: input.items },
    couponHistory,
    await getCurrentInventory(),
    req.user?.id,
  );
  res.json({
    data: {
      ...evaluateCoupon(input.couponCode, quote.items, couponHistory, req.user?.id),
      cartIssues: quote.issues,
    },
  });
});

commerceRouter.post('/orders', authenticate, async (req, res) => {
  const result = await createOrder(orderRequestSchema.parse(req.body), req.user!);
  res.status(result.replayed ? 200 : 201).json({ data: result.order });
});

commerceRouter.get('/orders', authenticate, async (req, res) => {
  res.json({ data: await listOrders(req.user!.id) });
});

commerceRouter.get('/orders/:orderId', authenticate, async (req, res) => {
  res.json({ data: await getOrder(req.user!.id, z.string().parse(req.params.orderId)) });
});

commerceRouter.get('/tracking/:trackingId', authenticate, async (req, res) => {
  const result = await getTracking(req.user!.id, z.string().parse(req.params.trackingId));
  res.json({ data: result.tracking });
});

commerceRouter.post('/tracking/:trackingId/advance', authenticate, async (req, res) => {
  const { expectedStage } = z
    .object({ expectedStage: z.number().int().min(0).max(4) })
    .strict()
    .parse(req.body);
  const result = await getTracking(
    req.user!.id,
    z.string().parse(req.params.trackingId),
    expectedStage,
  );
  res.status(result.conflict ? 409 : 200).json({
    data: result.tracking,
    ...(result.conflict
      ? {
          error: {
            code: 'TRACKING_CHANGED',
            message: 'Tracking has already progressed. The latest status is shown.',
          },
        }
      : {}),
  });
});
