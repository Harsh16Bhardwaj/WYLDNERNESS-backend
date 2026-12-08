import { z } from 'zod';
import { getAllCategories, getAllProducts, getAllVariants } from './catalogue.repository.js';
import { groupSchema } from './catalogue.schema.js';
import { HttpError } from '../../utils/http-error.js';

const variants = getAllVariants();

const list = (allowed: string[]) =>
  z
    .array(z.enum(allowed, 'Choose a supported catalogue value.'))
    .max(50)
    .transform((values) => [...new Set(values)]);

const price = z
  .string()
  .regex(
    /^\d+(?:\.\d{1,2})?$/,
    'Enter a non-negative rupee amount with at most two decimal places.',
  )
  .transform(Number)
  .refine((value) => Number.isSafeInteger(Math.round(value * 100)), 'Price is too large.')
  .optional();

const productQuerySchema = z
  .object({
    collectionGroup: groupSchema.optional(),
    category: z
      .enum(
        getAllCategories().map((category) => category.slug),
        'Unknown category.',
      )
      .optional(),
    q: z.string().trim().max(120).optional(),
    color: list([...new Set(variants.map((v) => v.options.color))]),
    size: list([...new Set(variants.map((v) => v.options.size))]),
    activity: list([
      ...new Set(getAllProducts().flatMap((p) => p.personalization.activities)),
    ]),
    minPrice: price,
    maxPrice: price,
    inStock: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    quick: z.enum(['new', 'archive']).optional(),
  })
  .strict();

export type ProductQuery = z.infer<typeof productQuerySchema>;

// Express gives one value as a string and repeated values as an array.
function toFilterArray(value: unknown) {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

export function parseProductQuery(input: Record<string, unknown>): ProductQuery {
  const query = productQuerySchema.parse({
    ...input,
    color: toFilterArray(input.color),
    size: toFilterArray(input.size),
    activity: toFilterArray(input.activity),
  });

  // Compare related fields in plain TypeScript after their shapes are validated.
  const fields: Record<string, string> = {};

  if (
    query.minPrice !== undefined &&
    query.maxPrice !== undefined &&
    query.minPrice > query.maxPrice
  ) {
    fields.maxPrice = 'Maximum price must be at least the minimum.';
  }

  if (query.category && query.collectionGroup) {
    const category = getAllCategories().find((category) => category.slug === query.category)!;
    const belongsToGroup = getAllProducts().some(
      (product) =>
        product.categoryId === category.id &&
        product.collectionGroup === query.collectionGroup,
    );

    if (!belongsToGroup) {
      fields.category = 'This category does not belong to that collection group.';
    }
  }

  if (Object.keys(fields).length) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Please correct the highlighted fields.',
      fields,
    );
  }

  return query;
}

export function normalizeSearch(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
