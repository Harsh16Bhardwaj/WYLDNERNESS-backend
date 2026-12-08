import { prisma } from '../../lib/prisma.js';
import { catalogueSchema } from './catalogue.schema.js';

// Catalogue content is immutable at runtime. Load Neon rows once per process.
const [metadata, productRows, variantRows, categoryRows, assetRows] = await Promise.all([
  prisma.catalogMetadata.findUniqueOrThrow({ where: { id: 'catalogue' } }),
  prisma.product.findMany({ orderBy: { id: 'asc' } }),
  prisma.variant.findMany({ orderBy: { id: 'asc' } }),
  prisma.category.findMany({ orderBy: { id: 'asc' } }),
  prisma.asset.findMany({ orderBy: { id: 'asc' } }),
]);

const catalogue = catalogueSchema.parse({
  ...(metadata.data as object),
  products: productRows.map((row) => row.data),
  variants: variantRows.map((row) => row.data),
  categories: categoryRows.map((row) => row.data),
  assets: assetRows.map((row) => row.data),
});

function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) {
    throw new Error(`Duplicate catalogue ${label}`);
  }
}

unique(
  catalogue.products.map((p) => p.id),
  'product IDs',
);

unique(
  catalogue.products.map((p) => p.slug),
  'slugs',
);

unique(
  catalogue.variants.map((v) => v.id),
  'variant IDs',
);

unique(
  catalogue.variants.map((v) => v.sku.toUpperCase()),
  'SKUs',
);

unique(
  catalogue.categories.map((c) => c.id),
  'category IDs',
);

unique(
  catalogue.categories.map((c) => c.slug),
  'category slugs',
);

unique(
  catalogue.assets.map((a) => a.id),
  'asset IDs',
);

const products = new Map(catalogue.products.map((p) => [p.id, p]));

const variants = new Map(catalogue.variants.map((v) => [v.id, v]));

const assets = new Map(catalogue.assets.map((a) => [a.id, a]));

for (const product of catalogue.products) {
  if (
    !catalogue.categories.some((c) => c.id === product.categoryId) ||
    !product.variantIds.includes(product.defaultVariantId)
  ) {
    throw new Error(`Invalid category/default variant: ${product.id}`);
  }
  for (const id of product.variantIds) {
    if (variants.get(id)?.productId !== product.id) {
      throw new Error(`Invalid variant relationship: ${id}`);
    }
  }
  for (const id of [...product.assetIds, ...Object.values(product.galleryByColor).flat()]) {
    if (assets.get(id)?.productId !== product.id) {
      throw new Error(`Invalid gallery relationship: ${id}`);
    }
  }
  for (const id of product.relatedProductIds) {
    if (!products.has(id)) {
      throw new Error(`Invalid related product: ${id}`);
    }
  }
}

for (const variant of catalogue.variants) {
  if (!products.get(variant.productId)?.variantIds.includes(variant.id)) {
    throw new Error(`Orphan variant: ${variant.id}`);
  }
  for (const id of variant.assetIds) {
    if (
      assets.get(id)?.productId !== variant.productId ||
      assets.get(id)?.color !== variant.options.color
    ) {
      throw new Error(`Invalid variant image: ${id}`);
    }
  }
}

// Freeze seed objects so service code cannot accidentally alter canonical facts.
function freeze(value: unknown) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}

freeze(catalogue);

export const getAllProducts = () => catalogue.products;

export const getProductById = (id: string) => products.get(id);

export const getProductBySlug = (slug: string) =>
  catalogue.products.find((p) => p.slug === slug && p.status === 'active');

export const getAllCategories = () => catalogue.categories;

export const getCategoryBySlug = (slug: string) =>
  catalogue.categories.find((c) => c.slug === slug);

export const getAllVariants = () => catalogue.variants;

export const getVariantsByProductId = (id: string) =>
  (products.get(id)?.variantIds ?? []).map((id) => variants.get(id)!);

export const getAssetsByProductId = (id: string) =>
  (products.get(id)?.assetIds ?? []).map((id) => assets.get(id)!);

export const getAssetById = (id: string) => assets.get(id);
