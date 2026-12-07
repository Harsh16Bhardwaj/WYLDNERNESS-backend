import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { getProductById } from '../catalogue/catalogue.repository.js';

const schema = z.object({
  id: z.string(),
  productId: z.string(),
  userId: z.string().nullable(),
  reviewerName: z.string(),
  rating: z.number().int().min(1).max(5),
  title: z.string(),
  comment: z.string(),
  createdAt: z.iso.datetime(),
  isDemo: z.literal(true),
});

const reviews = z
  .array(schema)
  .parse(
    JSON.parse(
      readFileSync(new URL('../../../data/seed/reviews.seed.json', import.meta.url), 'utf8'),
    ),
  );

if (
  new Set(reviews.map((review) => review.id)).size !== reviews.length ||
  reviews.some((review) => !getProductById(review.productId))
) {
  throw new Error('Invalid sample review references');
}
export const getReviews = (productId: string) =>
  reviews.filter((review) => review.productId === productId);

export function summarizeReviews(
  records: {
    rating: number;
    isDemo: boolean;
  }[],
) {
  const distribution: Record<number, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  for (const review of records) {
    distribution[review.rating] = (distribution[review.rating] ?? 0) + 1;
  }
  return {
    average: records.length
      ? Math.round(
          (records.reduce((sum, review) => sum + review.rating, 0) / records.length) * 10,
        ) / 10
      : null,
    count: records.length,
    distribution,
    includesDemoReviews: records.some((review) => review.isDemo),
  };
}

export function getRatingSummary(productId: string) {
  const { average, count, includesDemoReviews } = summarizeReviews(getReviews(productId));
  return {
    average,
    count,
    includesDemoReviews,
  };
}
