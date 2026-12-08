import {
  getAllCategories,
  getAssetById,
  getVariantsByProductId,
} from './catalogue.repository.js';
import type { SeedProduct, SeedVariant } from './catalogue.schema.js';
import { getDiscountPercent, getLaunchPrice } from './pricing.js';
import { getRatingSummary } from '../reviews/reviews.repository.js';

type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface EffectiveVariant extends SeedVariant {
  compareAtPriceMinor: number;
  discountPercent: number;
  availability: StockStatus;
}

export function effectiveVariants(
  product: SeedProduct,
  inventory: Record<string, number>,
): EffectiveVariant[] {
  return getVariantsByProductId(product.id).map((variant) => {
    const availableStock = inventory[variant.id]!;
    let stockStatus: StockStatus = 'in_stock';

    if (availableStock === 0) {
      stockStatus = 'out_of_stock';
    } else if (availableStock <= variant.lowStockThreshold) {
      stockStatus = 'low_stock';
    }

    return {
      ...variant,
      ...getLaunchPrice(variant.priceMinor, getDiscountPercent(product.id)),
      availableStock,
      maxOrderQuantity: Math.min(variant.maxOrderQuantity, availableStock),
      availability: stockStatus,
    };
  });
}

function cheapest(variants: EffectiveVariant[]) {
  const sorted = [...variants].sort((first, second) => {
    const priceDifference = first.priceMinor - second.priceMinor;
    return priceDifference || first.id.localeCompare(second.id);
  });

  return sorted[0]!;
}

function availability(variants: EffectiveVariant[]) {
  if (variants.some((variant) => variant.availability === 'in_stock')) {
    return 'in_stock';
  }

  if (variants.some((variant) => variant.availableStock > 0)) {
    return 'low_stock';
  }

  return 'out_of_stock';
}

export function toProductSummary(product: SeedProduct, variants: EffectiveVariant[]) {
  const reference = cheapest(variants);
  const category = getAllCategories().find((category) => category.id === product.categoryId)!;
  const colors = [...new Set(variants.map((variant) => variant.options.color))].map(
    (color) => {
      const eligible = variants.filter((variant) => variant.options.color === color);
      const first = cheapest(eligible);
      const gallery = (product.galleryByColor[color] ?? [])
        .map((id) => getAssetById(id)!)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      return {
        color,
        colorName: color.charAt(0).toUpperCase() + color.slice(1),
        colorHex: first.colorHex,
        primaryImageUrl: first.primaryImageUrl,
        hoverImageUrl: gallery.find((image) => image.role === 'back')?.secureUrl ?? null,
        startingPriceMinor: first.priceMinor,
        compareAtPriceMinor: first.compareAtPriceMinor,
        available: eligible.some((variant) => variant.availableStock > 0),
        availability: availability(eligible),
        defaultVariantId: first.id,
        priceRangeMinor: {
          min: first.priceMinor,
          max: Math.max(...eligible.map((variant) => variant.priceMinor)),
        },
      };
    },
  );
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: {
      id: category.id,
      slug: category.slug,
      name: category.name,
    },
    collectionGroup: product.collectionGroup,
    shortDescription: product.shortDescription,
    badge: product.badge,
    startingPriceMinor: reference.priceMinor,
    compareAtPriceMinor: reference.compareAtPriceMinor,
    discountPercent: reference.discountPercent,
    priceRangeMinor: {
      min: reference.priceMinor,
      max: Math.max(...variants.map((variant) => variant.priceMinor)),
    },
    rating: getRatingSummary(product.id),
    defaultColor: reference.options.color,
    mainImageUrl: reference.primaryImageUrl,
    colors,
    matchingVariantIds: variants.map((variant) => variant.id),
    availability: availability(variants),
  };
}

export function toProductDetail(product: SeedProduct, variants: EffectiveVariant[]) {
  return {
    ...toProductSummary(product, variants),
    description: product.description,
    features: product.features,
    materials: product.materials,
    specifications: product.specifications,
    specificationStatus: product.specificationStatus,
    care: product.care,
    gender: product.gender,
    fit: product.fit,
    sizeGuideId: product.sizeGuideId,
    defaultVariantId: product.defaultVariantId,
    variants: variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      options: variant.options,
      colorHex: variant.colorHex,
      priceMinor: variant.priceMinor,
      compareAtPriceMinor: variant.compareAtPriceMinor,
      availableStock: variant.availableStock,
      maxOrderQuantity: variant.maxOrderQuantity,
      availability: variant.availability,
      weightG: variant.weightG,
      primaryImageUrl: variant.primaryImageUrl,
    })),
    galleryByColor: Object.fromEntries(
      Object.entries(product.galleryByColor).map(([color, ids]) => [
        color,
        ids
          .map((id) => {
            const asset = getAssetById(id)!;
            return {
              id: asset.id,
              url: asset.secureUrl,
              alt: asset.alt,
              role: asset.role,
              color: asset.color,
              sortOrder: asset.sortOrder,
            };
          })
          .sort((a, b) => a.sortOrder - b.sortOrder),
      ]),
    ),
    personalization: product.personalization,
    shipping: product.shipping,
    relatedProductIds: product.relatedProductIds,
  };
}
