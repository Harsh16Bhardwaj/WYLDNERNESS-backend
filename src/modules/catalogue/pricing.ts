export function getDiscountPercent(productId: string): number {
  const hash = [...productId].reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return [10, 12, 15][hash % 3]!;
}

export function getLaunchPrice(priceMinor: number, discountPercent: number) {
  if (
    !Number.isSafeInteger(priceMinor) ||
    priceMinor < 0 ||
    ![10, 12, 15].includes(discountPercent)
  ) {
    throw new Error('Invalid launch price input');
  }

  return {
    compareAtPriceMinor: priceMinor,
    priceMinor: Math.round((priceMinor * (100 - discountPercent)) / 100),
    discountPercent,
  };
}
