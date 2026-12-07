import { z } from 'zod';

// Validate the fields read from the supplied JSON once, when the catalogue loads.

const strings = z.array(z.string());

export const groupSchema = z.enum(['wear', 'carry', 'dwell']);

export const productSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  status: z.string(),
  categoryId: z.string(),
  collectionGroup: groupSchema,
  variantIds: strings,
  assetIds: strings,
  relatedProductIds: strings,
  defaultVariantId: z.string(),
  defaultColor: z.string(),
  mainImageUrl: z.url(),
  galleryByColor: z.record(z.string(), strings),
  searchText: z.string(),
  shortDescription: z.string(),
  description: z.string(),
  badge: z.string().nullable(),
  features: strings,
  materials: strings,
  specifications: z.record(z.string(), z.unknown()),
  specificationStatus: z.string(),
  care: strings,
  gender: z.string(),
  fit: z.string().nullable(),
  sizeGuideId: z.string().nullable(),
  personalization: z.object({
    activities: strings,
    seasons: strings,
    conditions: strings,
    tripDuration: strings,
    carryStyle: z.string(),
    useCase: z.string(),
    recommendationStatus: z.string(),
  }),
  shipping: z.object({
    dispatchDays: z.array(z.number().int()),
    returnDays: z.number().int(),
    warrantyMonths: z.number().int(),
    policyStatus: z.string(),
  }),
});

export const variantSchema = z.object({
  id: z.string(),
  productId: z.string(),
  sku: z.string(),
  options: z.object({
    color: z.string(),
    size: z.string(),
  }),
  colorHex: z.string().regex(/^#[a-f0-9]{6}$/i),
  priceMinor: z.number().int().positive(),
  availableStock: z.number().int().nonnegative(),
  maxOrderQuantity: z.number().int().nonnegative(),
  lowStockThreshold: z.number().int().nonnegative(),
  weightG: z.number().nullable(),
  primaryImageUrl: z.url(),
  assetIds: strings,
});

export const categorySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  sortOrder: z.number(),
});

export const assetSchema = z.object({
  id: z.string(),
  productId: z.string(),
  color: z.string(),
  role: z.string(),
  secureUrl: z.url(),
  alt: z.string(),
  sortOrder: z.number(),
});

export const catalogueSchema = z.object({
  schemaVersion: z.string(),
  products: z.array(productSchema),
  variants: z.array(variantSchema),
  categories: z.array(categorySchema),
  assets: z.array(assetSchema),
});

export type SeedProduct = z.infer<typeof productSchema>;

export type SeedVariant = z.infer<typeof variantSchema>;

export type SeedAsset = z.infer<typeof assetSchema>;

export type CollectionGroup = z.infer<typeof groupSchema>;
