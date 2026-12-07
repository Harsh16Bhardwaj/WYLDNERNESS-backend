import {
  getAllProducts,
  getProductBySlug,
  getAllCategories,
  getAllVariants,
  getCategoryBySlug,
  getVariantsByProductId,
} from './catalogue.repository.js';
import { getCurrentInventory } from './inventory.js';
import {
  effectiveVariants,
  toProductSummary,
  toProductDetail,
  type EffectiveVariant,
} from './catalogue.mappers.js';
import { getDiscountPercent, getLaunchPrice } from './pricing.js';
import { normalizeSearch, type ProductQuery } from './catalogue.query.js';
import { HttpError } from '../../utils/http-error.js';
import { getReviews, summarizeReviews } from '../reviews/reviews.repository.js';

export function matchesVariant(variant: EffectiveVariant, query: ProductQuery) {
  // Every variant filter must match the same SKU, not different sizes/colours of a product.
  return (
    (!query.color.length || query.color.includes(variant.options.color)) &&
    (!query.size.length || query.size.includes(variant.options.size)) &&
    (!query.inStock || variant.availableStock > 0) &&
    (query.minPrice === undefined || variant.priceMinor >= Math.round(query.minPrice * 100)) &&
    (query.maxPrice === undefined || variant.priceMinor <= Math.round(query.maxPrice * 100))
  );
}

export async function getProducts(query: ProductQuery) {
  const inventory = await getCurrentInventory();
  const tokens = normalizeSearch(query.q ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const looksLikeSku = /^WYLD-\d+-[A-Z0-9]+-[A-Z0-9-]+$/i.test(query.q ?? '');
  const exact = looksLikeSku
    ? getAllVariants().find((v) => v.sku.toUpperCase() === query.q!.toUpperCase())
    : undefined;

  if (looksLikeSku && !exact) {
    return {
      items: [],
      totalItems: 0,
    };
  }

  const category = query.category ? getCategoryBySlug(query.category) : null;
  const items = getAllProducts()
    .filter((product) => product.status === 'active')
    .flatMap((product) => {
      if (exact && exact.productId !== product.id) {
        return [];
      }
      if (!exact && tokens.some((token) => !product.searchText.includes(token))) {
        return [];
      }
      if (query.collectionGroup && product.collectionGroup !== query.collectionGroup) {
        return [];
      }
      if (category && product.categoryId !== category.id) {
        return [];
      }
      if (
        query.activity.length &&
        !query.activity.some((value) => product.personalization.activities.includes(value))
      ) {
        return [];
      }
      if (query.quick && product.badge !== (query.quick === 'new' ? 'New' : 'Archive offer')) {
        return [];
      }
      const matching = effectiveVariants(product, inventory).filter(
        (variant) => (!exact || variant.id === exact.id) && matchesVariant(variant, query),
      );

      return matching.length ? [toProductSummary(product, matching)] : [];
    });

  return {
    items,
    totalItems: items.length,
  };
}

export async function getProduct(slug: string) {
  const product = getProductBySlug(slug);

  if (!product) {
    throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'This product could not be found.');
  }

  return toProductDetail(product, effectiveVariants(product, await getCurrentInventory()));
}

export async function getNavigation() {
  const inventory = await getCurrentInventory();
  const active = getAllProducts().filter((p) => p.status === 'active');
  return {
    groups: (['wear', 'carry', 'dwell'] as const).map((group) => ({
      id: group,
      name: group.toUpperCase(),
      categories: getAllCategories()
        .filter((category) =>
          active.some((p) => p.collectionGroup === group && p.categoryId === category.id),
        )
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((category) => ({
          id: category.id,
          slug: category.slug,
          name: category.name,
          products: active
            .filter((p) => p.collectionGroup === group && p.categoryId === category.id)
            .map((product) => ({
              id: product.id,
              slug: product.slug,
              name: product.name,
              startingPriceMinor: Math.min(
                ...effectiveVariants(product, inventory).map((v) => v.priceMinor),
              ),
            })),
        })),
    })),
  };
}

export function getCategories() {
  const products = getAllProducts().filter((p) => p.status === 'active');
  const variants = getAllVariants();
  const prices = variants.map(
    (v) => getLaunchPrice(v.priceMinor, getDiscountPercent(v.productId)).priceMinor,
  );
  return {
    collectionGroups: (['wear', 'carry', 'dwell'] as const).map((id) => ({
      id,
      name: id.toUpperCase(),
      productCount: products.filter((p) => p.collectionGroup === id).length,
    })),
    categories: getAllCategories().flatMap((category) => {
      const members = products.filter((p) => p.categoryId === category.id);
      return [...new Set(members.map((p) => p.collectionGroup))].map((group) => ({
        id: category.id,
        slug: category.slug,
        name: category.name,
        collectionGroup: group,
        productCount: members.filter((p) => p.collectionGroup === group).length,
        sizes: [
          ...new Set(
            members
              .filter((p) => p.collectionGroup === group)
              .flatMap((p) => getVariantsByProductId(p.id).map((v) => v.options.size)),
          ),
        ],
      }));
    }),
    filterOptions: {
      colors: [...new Set(variants.map((v) => v.options.color))].map((value) => ({
        value,
        label: value.charAt(0).toUpperCase() + value.slice(1),
        hex: variants.find((v) => v.options.color === value)!.colorHex,
      })),
      activities: [...new Set(products.flatMap((p) => p.personalization.activities))],
      priceRangeMinor: {
        min: Math.min(...prices),
        max: Math.max(...prices),
      },
    },
  };
}

export function getProductReviews(slug: string) {
  const product = getProductBySlug(slug);
  if (!product) {
    throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'This product could not be found.');
  }
  const reviews = getReviews(product.id);
  return {
    reviews,
    summary: summarizeReviews(reviews),
  };
}
