import { readFile } from 'node:fs/promises';
import { prisma } from '../src/lib/prisma.js';
import { json } from '../src/lib/records.js';
import { catalogueSchema } from '../src/modules/catalogue/catalogue.schema.js';

async function seed() {
  const raw = JSON.parse(
    await readFile(new URL('../data/seed/catalog.json', import.meta.url), 'utf8'),
  );
  const catalogue = catalogueSchema.parse(raw);
  const reviews = JSON.parse(
    await readFile(new URL('../data/seed/reviews.seed.json', import.meta.url), 'utf8'),
  );
  const coupons = JSON.parse(
    await readFile(new URL('../data/seed/coupons.seed.json', import.meta.url), 'utf8'),
  );
  const { products, variants, categories, assets, ...metadata } = raw;

  // Insert missing seed rows only. Rerunning must never reset purchased inventory.
  await prisma.$transaction(
    async (transaction) => {
      await transaction.catalogMetadata.upsert({
        where: { id: 'catalogue' },
        create: { id: 'catalogue', data: metadata },
        update: {},
      });
      await transaction.category.createMany({
        data: catalogue.categories.map((item) => ({
          id: item.id,
          slug: item.slug,
          data: json(item),
        })),
        skipDuplicates: true,
      });
      await transaction.product.createMany({
        data: catalogue.products.map((item) => ({
          id: item.id,
          slug: item.slug,
          name: item.name,
          categoryId: item.categoryId,
          data: json(item),
        })),
        skipDuplicates: true,
      });
      await transaction.variant.createMany({
        data: catalogue.variants.map((item) => ({
          id: item.id,
          sku: item.sku,
          productId: item.productId,
          data: json(item),
        })),
        skipDuplicates: true,
      });
      await transaction.asset.createMany({
        data: catalogue.assets.map((item) => ({
          id: item.id,
          productId: item.productId,
          data: json(item),
        })),
        skipDuplicates: true,
      });
      await transaction.inventory.createMany({
        data: catalogue.variants.map((item) => ({
          variantId: item.id,
          quantity: item.availableStock,
        })),
        skipDuplicates: true,
      });
      await transaction.coupon.createMany({
        data: coupons.map((item: { id: string; code: string }) => ({
          id: item.id,
          code: item.code,
          data: json(item),
        })),
        skipDuplicates: true,
      });
      await transaction.review.createMany({
        data: reviews.map((item: { id: string; productId: string }) => ({
          id: item.id,
          productId: item.productId,
          data: json(item),
        })),
        skipDuplicates: true,
      });
    },
    { timeout: 60_000 },
  );

  console.log(
    `Seed complete: ${catalogue.products.length} products, ${catalogue.variants.length} variants, ${catalogue.assets.length} assets, ${reviews.length} sample reviews, ${coupons.length} coupons.`,
  );
}

try {
  await seed();
} catch (error) {
  console.error(
    'Seed failed:',
    error instanceof Error ? error.name : 'UnknownError',
    (error as { code?: string }).code ?? '',
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
