import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { getDiscountPercent, getLaunchPrice } from '../../../src/modules/catalogue/pricing.js';
import { summarizeReviews } from '../../../src/modules/reviews/reviews.repository.js';
import {
  getAllProducts,
  getAllVariants,
} from '../../../src/modules/catalogue/catalogue.repository.js';

let app: Express;
let directory: string;
let checksum: string;

const source = new URL('../../../data/seed/catalog.json', import.meta.url);

const hash = async () =>
  createHash('sha256')
    .update(await readFile(source))
    .digest('hex');

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'wylderness-catalogue-'));
  process.env.DATA_DIR = directory;
  checksum = await hash();
  app = (await import('../../../src/app.js')).default;
});

afterAll(async () => {
  expect(await hash()).toBe(checksum);
  await rm(directory, {
    recursive: true,
    force: true,
  });
});

const list = (query = '') => request(app).get(`/api/v1/products${query}`);

describe('catalogue API', () => {
  it('returns all 24 active products, including sold-out gear, without raw asset metadata', async () => {
    const response = await list().expect(200);
    expect(response.body.data.totalItems).toBe(24);
    expect(
      response.body.data.items.find((p: { id: string }) => p.id === 'wyld-11').availability,
    ).toBe('out_of_stock');
    expect(response.body.data.items[0].specifications).toBeUndefined();
    expect(response.body.data.items[0].assets).toBeUndefined();
  });
  it('derives category/group counts, canonical sizes and colors', async () => {
    const { body } = await request(app).get('/api/v1/categories').expect(200);
    expect(body.data.collectionGroups.map((g: { productCount: number }) => g.productCount)).toEqual(
      [8, 9, 7],
    );
    expect(body.data.categories).toHaveLength(15);
    expect(body.data.filterOptions.colors).toHaveLength(5);
    expect(body.data.categories.find((c: { slug: string }) => c.slug === 'footwear').sizes).toEqual(
      ['UK6', 'UK7', 'UK8', 'UK9', 'UK10', 'UK11'],
    );
    expect(body.data.filterOptions.activities).toHaveLength(19);
  });
  it('uses the same effective price in navigation, detail and unfiltered summaries', async () => {
    const nav = (await request(app).get('/api/v1/navigation').expect(200)).body.data;
    const detail = (await request(app).get('/api/v1/products/strata-shell').expect(200)).body.data;
    const summary = (await list('?q=strata').expect(200)).body.data.items[0];
    const products = nav.groups.flatMap(
      (g: {
        categories: {
          products: {
            id: string;
            startingPriceMinor: number;
          }[];
        }[];
      }) => g.categories.flatMap((c) => c.products),
    );
    expect(products).toHaveLength(24);
    expect(products.find((p: { id: string }) => p.id === detail.id).startingPriceMinor).toBe(
      detail.startingPriceMinor,
    );
    expect(summary.startingPriceMinor).toBe(detail.startingPriceMinor);
  });
  it('resolves detail galleries/variants and returns 404 for an unknown product', async () => {
    const detail = (await request(app).get('/api/v1/products/strata-shell').expect(200)).body.data;
    expect(detail.variants).toHaveLength(10);
    expect(detail.galleryByColor.obsidian).toHaveLength(7);
    expect(detail.galleryByColor.lichen.every((a: { color: string }) => a.color === 'lichen')).toBe(
      true,
    );
    expect(detail.variants[0].availableStock).toBe(2);
    expect(detail.variants[0].compareAtPriceMinor).toBe(1290000);
    await request(app).get('/api/v1/products/not-a-product').expect(404);
    await request(app).get('/api/v1/products/not-a-product/reviews').expect(404);
  });
  it.each(['rain jacket', 'NYLON', 'rucksack', 'merino', 'olive backpack'])(
    'searches canonical metadata for %s',
    async (q) => {
      expect(
        (await list(`?q=${encodeURIComponent(q)}`).expect(200)).body.data.totalItems,
      ).toBeGreaterThan(0);
    },
  );
  it('handles exact SKUs independently and retains the selected variant restriction', async () => {
    const result = (await list('?q=wyld-01-lic-l').expect(200)).body.data;
    expect(result.totalItems).toBe(1);
    expect(result.items[0].matchingVariantIds).toEqual(['wyld-01-lichen-l']);
    expect((await list('?q=WYLD-01-LIC-L&color=obsidian').expect(200)).body.data.totalItems).toBe(
      0,
    );
    expect((await list('?q=WYLD-01-ZZZ-L').expect(200)).body.data.totalItems).toBe(0);
  });
  it('supports empty/literal queries and honest empty results', async () => {
    expect((await list('?q=').expect(200)).body.data.totalItems).toBe(24);
    await list('?q=%5B%28.*').expect(200);
    expect((await list('?q=no-such-unicorn-equipment').expect(200)).body.data.items).toEqual([]);
  });
  it('filters scope, activities and canonical quick badges', async () => {
    expect((await list('?collectionGroup=wear').expect(200)).body.data.totalItems).toBe(8);
    expect(
      (await list('?collectionGroup=carry&category=shelter').expect(200)).body.data.totalItems,
    ).toBe(2);
    expect((await list('?quick=new').expect(200)).body.data.totalItems).toBe(3);
    expect((await list('?quick=archive').expect(200)).body.data.totalItems).toBe(4);
    expect(
      (await list('?activity=backpacking&activity=trekking').expect(200)).body.data.totalItems,
    ).toBeGreaterThan(0);
  });
  it('combines variant filters against one SKU and parses false literally', async () => {
    expect(
      (await list('?q=strata&color=lichen&size=M&inStock=true').expect(200)).body.data.totalItems,
    ).toBe(0);
    expect(
      (await list('?q=strata&color=lichen&size=M&inStock=false').expect(200)).body.data.totalItems,
    ).toBe(1);
    const result = (
      await list('?q=strata&color=lichen&color=obsidian&size=M&size=L&inStock=true').expect(200)
    ).body.data;
    expect(result.totalItems).toBe(1);
    expect(result.items[0].matchingVariantIds).not.toContain('wyld-01-lichen-m');
    expect((await list('?inStock=false').expect(200)).body.data.totalItems).toBe(24);
  });
  it('uses matching promotional variant prices with corresponding reference prices', async () => {
    const result = (await list('?q=source%20flask&size=1000ML').expect(200)).body.data.items[0];
    const seed = getAllVariants().find((v) => v.id === result.matchingVariantIds[0])!;
    const expected = getLaunchPrice(seed.priceMinor, getDiscountPercent(seed.productId));
    expect(result.startingPriceMinor).toBe(expected.priceMinor);
    expect(result.compareAtPriceMinor).toBe(seed.priceMinor);
    expect(
      (
        await list(
          `?q=source%20flask&size=1000ML&maxPrice=${(expected.priceMinor - 1) / 100}`,
        ).expect(200)
      ).body.data.totalItems,
    ).toBe(0);
    expect(
      (
        await list(`?q=source%20flask&size=1000ML&minPrice=${expected.priceMinor / 100}`).expect(
          200,
        )
      ).body.data.totalItems,
    ).toBe(1);
  });
  it.each([
    'collectionGroup=unknown',
    'collectionGroup=wear&category=shelter',
    'category=nope',
    'color=blue',
    'size=giant',
    'activity=spacewalking',
    'minPrice=2&maxPrice=1',
    'minPrice=1.005',
    'inStock=1',
    'sort=price-asc',
  ])('rejects malformed queries: %s', async (query) => {
    const response = await list(`?${query}`).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('aggregates actual sample review records with explicit fictional status', async () => {
    const result = (await request(app).get('/api/v1/products/strata-shell/reviews').expect(200))
      .body.data;
    expect(result.reviews.length).toBeGreaterThanOrEqual(3);
    expect(
      result.reviews.every(
        (r: { isDemo: boolean; userId: unknown }) => r.isDemo && r.userId === null,
      ),
    ).toBe(true);
    expect(result.summary).toEqual(summarizeReviews(result.reviews));
    expect(result.summary.includesDemoReviews).toBe(true);
    expect(summarizeReviews([]).average).toBeNull();
  });
  it('reads current private inventory instead of stale seed summaries', async () => {
    const inventory = Object.fromEntries(getAllVariants().map((v) => [v.id, v.availableStock]));
    inventory['wyld-24-obsidian-one'] = 0;
    await writeFile(
      path.join(directory, 'inventory.json'),
      JSON.stringify({
        schemaVersion: 1,
        inventory,
      }),
    );
    const result = (await list('?q=plateau&inStock=true').expect(200)).body.data;
    expect(result.totalItems).toBe(0);
    const detail = (await request(app).get('/api/v1/products/plateau-table').expect(200)).body.data;
    expect(detail.availability).toBe('out_of_stock');
  });
});

describe('launch pricing', () => {
  it('is deterministic, integer-based and never stacks seed archive comparisons', () => {
    for (const product of getAllProducts()) {
      const percent = getDiscountPercent(product.id);
      expect([10, 12, 15]).toContain(percent);
      expect(getDiscountPercent(product.id)).toBe(percent);
      for (const variant of getAllVariants().filter((v) => v.productId === product.id)) {
        const result = getLaunchPrice(variant.priceMinor, percent);
        expect(Number.isInteger(result.priceMinor)).toBe(true);
        expect(result.compareAtPriceMinor).toBe(variant.priceMinor);
        expect(result.priceMinor).toBe(Math.round((variant.priceMinor * (100 - percent)) / 100));
      }
    }
  });
});
