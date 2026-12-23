import Decimal from 'decimal.js';
import type { DiscountType } from '../types/customer';

export const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isPacketProduct(product: {
  productType?: string | null;
  packType?: string | null;
  category?: string | null;
}): boolean {
  return resolveProductType(product) === 'packet';
}

export function resolveProductType(product: {
  productType?: string | null;
  packType?: string | null;
  category?: string | null;
}): 'packet' | 'jar' | 'other' {
  if (product.productType) {
    const t = product.productType.trim().toLowerCase();
    if (t === 'packet' || t === 'jar' || t === 'other') return t;
  }
  const cat = (product.category || '').trim().toLowerCase();
  if (cat === 'jar' || cat === 'jars') return 'jar';
  if (cat === 'packet' || cat === 'packets' || cat === 'packer') return 'packet';

  const p = (product.packType || '').trim().toLowerCase();
  if (p === 'jar' || p === 'bottle' || p === 'tub' || p === 'tin' || p === 'box') return 'jar';
  if (p === 'packet' || p === 'pkt' || p === 'pack') return 'packet';
  return 'other';
}

function formatUnitPrice(val: Decimal): string {
  const fixed3 = val.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
  if (fixed3.endsWith('0')) {
    return val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  }
  return fixed3;
}

export interface ClientDiscountPreview {
  valid: boolean;
  error?: string;
  normalUnitPrice: string;
  finalUnitPrice: string;
  discountPerUnit: string;
  originalLineTotal: string;
  discountLineTotal: string;
  finalLineTotal: string;
}

export function computeDiscountPreview(
  normalPriceStr: string,
  quantity: number,
  discountType: DiscountType,
  discountValueStr: string | number
): ClientDiscountPreview {
  const normal = new Decimal(normalPriceStr || '0');
  const qty = new Decimal(quantity || 1);
  const originalLineTotal = normal.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  if (discountType === 'none' || discountValueStr === '' || discountValueStr === null || discountValueStr === undefined) {
    return {
      valid: true,
      normalUnitPrice: normal.toFixed(2),
      finalUnitPrice: normal.toFixed(2),
      discountPerUnit: '0.00',
      originalLineTotal: originalLineTotal.toFixed(2),
      discountLineTotal: '0.00',
      finalLineTotal: originalLineTotal.toFixed(2),
    };
  }

  let rawVal: Decimal;
  try {
    rawVal = new Decimal(discountValueStr);
  } catch {
    return {
      valid: false,
      error: 'Enter a valid number',
      normalUnitPrice: normal.toFixed(2),
      finalUnitPrice: normal.toFixed(2),
      discountPerUnit: '0.00',
      originalLineTotal: originalLineTotal.toFixed(2),
      discountLineTotal: '0.00',
      finalLineTotal: originalLineTotal.toFixed(2),
    };
  }

  if (rawVal.isNegative()) {
    return {
      valid: false,
      error: 'Discount cannot be negative',
      normalUnitPrice: normal.toFixed(2),
      finalUnitPrice: normal.toFixed(2),
      discountPerUnit: '0.00',
      originalLineTotal: originalLineTotal.toFixed(2),
      discountLineTotal: '0.00',
      finalLineTotal: originalLineTotal.toFixed(2),
    };
  }

  let exactFinal: Decimal;

  if (discountType === 'fixed_price') {
    if (rawVal.lessThanOrEqualTo(0)) {
      return { valid: false, error: 'Price must be > ₹0', normalUnitPrice: normal.toFixed(2), finalUnitPrice: normal.toFixed(2), discountPerUnit: '0.00', originalLineTotal: originalLineTotal.toFixed(2), discountLineTotal: '0.00', finalLineTotal: originalLineTotal.toFixed(2) };
    }
    if (rawVal.greaterThan(normal)) {
      return { valid: false, error: `Cannot exceed ₹${normal.toFixed(2)}`, normalUnitPrice: normal.toFixed(2), finalUnitPrice: normal.toFixed(2), discountPerUnit: '0.00', originalLineTotal: originalLineTotal.toFixed(2), discountLineTotal: '0.00', finalLineTotal: originalLineTotal.toFixed(2) };
    }
    exactFinal = rawVal;
  } else if (discountType === 'percentage') {
    if (rawVal.greaterThanOrEqualTo(100)) {
      return { valid: false, error: 'Must be less than 100%', normalUnitPrice: normal.toFixed(2), finalUnitPrice: normal.toFixed(2), discountPerUnit: '0.00', originalLineTotal: originalLineTotal.toFixed(2), discountLineTotal: '0.00', finalLineTotal: originalLineTotal.toFixed(2) };
    }
    exactFinal = normal.times(new Decimal(1).minus(rawVal.dividedBy(100)));
  } else {
    if (rawVal.greaterThanOrEqualTo(normal)) {
      return { valid: false, error: `Must be less than ₹${normal.toFixed(2)}`, normalUnitPrice: normal.toFixed(2), finalUnitPrice: normal.toFixed(2), discountPerUnit: '0.00', originalLineTotal: originalLineTotal.toFixed(2), discountLineTotal: '0.00', finalLineTotal: originalLineTotal.toFixed(2) };
    }
    exactFinal = normal.minus(rawVal);
  }

  const finalLineTotal = exactFinal.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const discountLineTotal = originalLineTotal.minus(finalLineTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    valid: true,
    normalUnitPrice: normal.toFixed(2),
    finalUnitPrice: formatUnitPrice(exactFinal),
    discountPerUnit: formatUnitPrice(normal.minus(exactFinal)),
    originalLineTotal: originalLineTotal.toFixed(2),
    discountLineTotal: discountLineTotal.greaterThan(0) ? discountLineTotal.toFixed(2) : '0.00',
    finalLineTotal: finalLineTotal.toFixed(2),
  };
}

export function formatDiscountLabel(discountType: DiscountType, discountValue: string | number): string {
  const num = Number(discountValue || 0);
  if (discountType === 'none' || num === 0) return 'Normal Price';
  if (discountType === 'fixed_price') return `Fixed Rate ₹${num.toFixed(2)}`;
  if (discountType === 'percentage') return `${num}% Off`;
  if (discountType === 'fixed_amount') return `₹${num.toFixed(2)} Off`;
  return '';
}

export interface ClientBillDiscountPreview {
  valid: boolean;
  error?: string;
  preBillTotal: string;
  billDiscountAmount: string;
  finalGrandTotal: string;
}

export function computeBillDiscountPreview(
  preBillTotalStr: string,
  discountType: DiscountType,
  discountValueStr: string | number
): ClientBillDiscountPreview {
  const base = new Decimal(preBillTotalStr || '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (discountType === 'none' || discountValueStr === '' || discountValueStr === null || discountValueStr === undefined) {
    return {
      valid: true,
      preBillTotal: base.toFixed(2),
      billDiscountAmount: '0.00',
      finalGrandTotal: base.toFixed(2),
    };
  }

  let raw: Decimal;
  try {
    raw = new Decimal(discountValueStr);
  } catch {
    return { valid: false, error: 'Enter a valid number', preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
  }

  if (raw.isNegative()) {
    return { valid: false, error: 'Discount cannot be negative', preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
  }

  let finalTotal: Decimal;
  if (discountType === 'fixed_price') {
    if (raw.lessThanOrEqualTo(0)) {
      return { valid: false, error: 'New total must be > ₹0', preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
    }
    if (raw.greaterThan(base)) {
      return { valid: false, error: `Cannot exceed ₹${base.toFixed(2)}`, preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
    }
    finalTotal = raw.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else if (discountType === 'percentage') {
    if (raw.greaterThanOrEqualTo(100)) {
      return { valid: false, error: 'Must be less than 100%', preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
    }
    finalTotal = base.times(new Decimal(1).minus(raw.dividedBy(100))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else {
    if (raw.greaterThanOrEqualTo(base)) {
      return { valid: false, error: `Must be less than ₹${base.toFixed(2)}`, preBillTotal: base.toFixed(2), billDiscountAmount: '0.00', finalGrandTotal: base.toFixed(2) };
    }
    finalTotal = base.minus(raw).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  const diff = base.minus(finalTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return {
    valid: true,
    preBillTotal: base.toFixed(2),
    billDiscountAmount: diff.greaterThan(0) ? diff.toFixed(2) : '0.00',
    finalGrandTotal: finalTotal.toFixed(2),
  };
}
