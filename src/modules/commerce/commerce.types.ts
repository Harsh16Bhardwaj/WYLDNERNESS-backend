import type { OrderItem } from './commerce.schema.js';

export interface CartIssue {
  code: string;
  message: string;
  variantId?: string;
}

export interface QuoteItem extends OrderItem {
  availableStock: number;
  maxOrderQuantity: number;
  collectionGroup: string;
}

export interface CartQuote {
  items: QuoteItem[];
  originalTotalMinor: number;
  subtotalMinor: number;
  productSavingsMinor: number;
  couponSavingsMinor: number;
  deliveryChargeMinor: number;
  totalSavingsMinor: number;
  payableMinor: number;
  appliedCoupon: string | null;
  issues: CartIssue[];
  canCheckout: boolean;
  quoteToken: string;
  expiresAt: string;
}
