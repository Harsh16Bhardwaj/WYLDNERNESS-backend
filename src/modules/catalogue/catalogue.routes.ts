import { Router } from 'express';
import { z } from 'zod';
import { parseProductQuery } from './catalogue.query.js';
import * as service from './catalogue.service.js';

export const catalogueRouter = Router();

catalogueRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

catalogueRouter.get('/navigation', async (_req, res) => {
  res.json({ data: await service.getNavigation() });
});

catalogueRouter.get('/categories', (_req, res) => {
  res.json({ data: service.getCategories() });
});

catalogueRouter.get('/products', async (req, res) => {
  const query = parseProductQuery(req.query);
  const products = await service.getProducts(query);
  res.json({ data: products });
});

const slug = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

catalogueRouter.get('/products/:slug/reviews', (req, res) => {
  res.json({ data: service.getProductReviews(slug.parse(req.params.slug)) });
});

catalogueRouter.get('/products/:slug', async (req, res) => {
  res.json({ data: await service.getProduct(slug.parse(req.params.slug)) });
});
