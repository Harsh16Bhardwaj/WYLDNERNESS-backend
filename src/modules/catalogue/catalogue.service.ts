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
  const search = query.q ?? '';
  const tokens = normalizeSearch(search).split(/\s+/).filter(Boolean);
  const looksLikeSku = /^WYLD-\d+-[A-Z0-9]+-[A-Z0-9-]+$/i.test(search);
  const exactVariant = looksLikeSku
    ? getAllVariants().find((variant) => variant.sku.toUpperCase() === search.toUpperCase())
    : undefined;

  if (looksLikeSku && !exactVariant) {
    return { items: [], totalItems: 0 };
  }

  const category = query.category ? getCategoryBySlug(query.category) : null;
  const items = [];

  for (const product of getAllProducts()) {
    if (product.status !== 'active') {
      continue;
    }
    if (exactVariant && exactVariant.productId !== product.id) {
      continue;
    }
    if (!exactVariant && tokens.some((token) => !product.searchText.includes(token))) {
      continue;
    }
    if (query.collectionGroup && product.collectionGroup !== query.collectionGroup) {
      continue;
    }
    if (category && product.categoryId !== category.id) {
      continue;
    }
    if (
      query.activity.length &&
      !query.activity.some((activity) => product.personalization.activities.includes(activity))
    ) {
      continue;
    }

    const expectedBadge = query.quick === 'new' ? 'New' : 'Archive offer';
    if (query.quick && product.badge !== expectedBadge) {
      continue;
    }

    // All selected filters must match the same size/colour variant.
    const matchingVariants = effectiveVariants(product, inventory).filter((variant) => {
      const matchesSku = !exactVariant || variant.id === exactVariant.id;
      return matchesSku && matchesVariant(variant, query);
    });

    if (matchingVariants.length) {
      items.push(toProductSummary(product, matchingVariants));
    }
  }

  return { items, totalItems: items.length };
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
  const activeProducts = getAllProducts().filter((product) => product.status === 'active');
  const groups = [];

  for (const group of ['wear', 'carry', 'dwell'] as const) {
    const categories = [];
    const sortedCategories = [...getAllCategories()].sort(
      (first, second) => first.sortOrder - second.sortOrder,
    );

    for (const category of sortedCategories) {
      const categoryProducts = activeProducts.filter(
        (product) => product.collectionGroup === group && product.categoryId === category.id,
      );
      if (!categoryProducts.length) {
        continue;
      }

      const products = categoryProducts.map((product) => {
        const prices = effectiveVariants(product, inventory).map(
          (variant) => variant.priceMinor,
        );
        return {
          id: product.id,
          slug: product.slug,
          name: product.name,
          startingPriceMinor: Math.min(...prices),
        };
      });

      categories.push({ id: category.id, slug: category.slug, name: category.name, products });
    }

    groups.push({ id: group, name: group.toUpperCase(), categories });
  }

  return { groups };
}

export function getCategories() {
  const products = getAllProducts().filter((product) => product.status === 'active');
  const variants = getAllVariants();
  const prices = variants.map(
    (variant) =>
      getLaunchPrice(variant.priceMinor, getDiscountPercent(variant.productId)).priceMinor,
  );
  const categories = [];

  for (const category of getAllCategories()) {
    const categoryProducts = products.filter((product) => product.categoryId === category.id);
    const groups = new Set(categoryProducts.map((product) => product.collectionGroup));

    for (const group of groups) {
      const groupProducts = categoryProducts.filter(
        (product) => product.collectionGroup === group,
      );
      const sizes = new Set<string>();

      for (const product of groupProducts) {
        for (const variant of getVariantsByProductId(product.id)) {
          sizes.add(variant.options.size);
        }
      }

      categories.push({
        id: category.id,
        slug: category.slug,
        name: category.name,
        collectionGroup: group,
        productCount: groupProducts.length,
        sizes: [...sizes],
      });
    }
  }

  const colorNames = [...new Set(variants.map((variant) => variant.options.color))];
  const colors = colorNames.map((color) => ({
    value: color,
    label: color.charAt(0).toUpperCase() + color.slice(1),
    hex: variants.find((variant) => variant.options.color === color)!.colorHex,
  }));

  return {
    collectionGroups: (['wear', 'carry', 'dwell'] as const).map((group) => ({
      id: group,
      name: group.toUpperCase(),
      productCount: products.filter((product) => product.collectionGroup === group).length,
    })),
    categories,
    filterOptions: {
      colors,
      activities: [
        ...new Set(products.flatMap((product) => product.personalization.activities)),
      ],
      priceRangeMinor: { min: Math.min(...prices), max: Math.max(...prices) },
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
