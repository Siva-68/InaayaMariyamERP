import Decimal from 'decimal.js';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export type ProductType = 'packet' | 'jar' | 'other';
export type SavedDiscountType = 'fixed_price' | 'percentage' | 'fixed_amount';
export type DiscountType = 'none' | SavedDiscountType;

export interface ProductLike {
  productType?: ProductType | string | null;
  packType?: string | null;
  category?: string | null;
}

/**
 * Determines if a product is a packet item eligible for discounts.
 * IMPORTANT: Never relies on product.name. Uses structured productType, category, and packType only.
 */
export function isPacketProduct(product: ProductLike): boolean {
  return resolveProductType(product) === 'packet';
}

/**
 * Normalizes productType from explicit stored field, structured category, or legacy packType.
 * Never inspects product.name.
 * Handles real-world legacy categories like "JAR", "Jar", "PACKET", "PACKER".
 */
export function resolveProductType(product: ProductLike): ProductType {
  if (product.productType) {
    const t = product.productType.toString().trim().toLowerCase();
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

export interface DiscountCalculationInput {
  normalPrice: string | number;
  quantity: number;
  productType?: ProductType | string | null;
  packType?: string | null;
  category?: string | null;
  discountType?: DiscountType;
  discountValue?: string | number | null;
}

export interface DiscountCalculationResult {
  eligible: boolean;
  discountType: DiscountType;
  discountValue: string;
  normalUnitPrice: string;
  finalUnitPrice: string; // Up to 3dp if non-zero thousandth (e.g. 35.625), else 2dp
  finalUnitPrice2dp: string;
  discountPerUnit: string;
  originalLineTotal: string;
  discountLineTotal: string;
  finalLineTotal: string;
}

export interface DiscountValidationError {
  code: string;
  message: string;
}

/**
 * Formats a unit price cleanly: preserves 3rd decimal place only when non-zero
 * (e.g. 35.625 stays "35.625", 35.000 becomes "35.00").
 */
export function formatUnitPrice(val: Decimal): string {
  const fixed3 = val.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
  if (fixed3.endsWith('0')) {
    return val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  }
  return fixed3;
}

/**
 * Strictly validates and computes a line item's discount using decimal.js.
 * Discounts are applied against normalPrice ONLY (no double discounts).
 * Jar / non-packet items NEVER receive discounts.
 */
export function calculateLineDiscount(
  input: DiscountCalculationInput
): { ok: true; result: DiscountCalculationResult } | { ok: false; error: DiscountValidationError } {
  const normal = new Decimal(input.normalPrice);
  const qty = new Decimal(input.quantity);

  if (!normal.isFinite() || normal.lessThanOrEqualTo(0)) {
    return {
      ok: false,
      error: { code: 'INVALID_PRICE', message: 'Product selling price must be greater than 0.' },
    };
  }
  if (!qty.isFinite() || qty.lessThanOrEqualTo(0) || !qty.isInteger()) {
    return {
      ok: false,
      error: { code: 'INVALID_QUANTITY', message: 'Quantity must be a positive whole number.' },
    };
  }

  const eligible = isPacketProduct({
    productType: input.productType,
    packType: input.packType,
    category: input.category,
  });

  const requestedType: DiscountType = input.discountType || 'none';
  const rawVal =
    input.discountValue !== undefined && input.discountValue !== null && input.discountValue !== ''
      ? new Decimal(input.discountValue)
      : new Decimal(0);

  if (!rawVal.isFinite() || rawVal.isNegative()) {
    return {
      ok: false,
      error: { code: 'INVALID_DISCOUNT', message: 'Discount value cannot be negative.' },
    };
  }

  const originalLineTotal = normal.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  // Enforce Packet-Only Discount rule on backend
  if (!eligible) {
    if (requestedType !== 'none' && !rawVal.isZero()) {
      return {
        ok: false,
        error: {
          code: 'DISCOUNT_NOT_ALLOWED_FOR_JAR',
          message: 'Discounts are only allowed for packet products. Jar and other products must use the normal selling price.',
        },
      };
    }
    return {
      ok: true,
      result: {
        eligible: false,
        discountType: 'none',
        discountValue: '0.00',
        normalUnitPrice: normal.toFixed(2),
        finalUnitPrice: normal.toFixed(2),
        finalUnitPrice2dp: normal.toFixed(2),
        discountPerUnit: '0.00',
        originalLineTotal: originalLineTotal.toFixed(2),
        discountLineTotal: '0.00',
        finalLineTotal: originalLineTotal.toFixed(2),
      },
    };
  }

  // No discount
  if (requestedType === 'none') {
    return {
      ok: true,
      result: {
        eligible: true,
        discountType: 'none',
        discountValue: '0.00',
        normalUnitPrice: normal.toFixed(2),
        finalUnitPrice: normal.toFixed(2),
        finalUnitPrice2dp: normal.toFixed(2),
        discountPerUnit: '0.00',
        originalLineTotal: originalLineTotal.toFixed(2),
        discountLineTotal: '0.00',
        finalLineTotal: originalLineTotal.toFixed(2),
      },
    };
  }

  let exactFinalUnit: Decimal;
  let storedDiscountValue: string;

  if (requestedType === 'fixed_price') {
    // Option A: Explicit discounted selling price
    if (rawVal.lessThanOrEqualTo(0)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_DISCOUNT_PRICE',
          message: 'Discounted selling price must be greater than ₹0.',
        },
      };
    }
    if (rawVal.greaterThan(normal)) {
      return {
        ok: false,
        error: {
          code: 'DISCOUNT_EXCEEDS_PRICE',
          message: `Discounted selling price (₹${rawVal.toFixed(2)}) cannot exceed the normal selling price (₹${normal.toFixed(2)}).`,
        },
      };
    }
    exactFinalUnit = rawVal;
    storedDiscountValue = rawVal.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(2);
  } else if (requestedType === 'percentage') {
    // Option B: Percentage discount
    if (rawVal.greaterThanOrEqualTo(100)) {
      return {
        ok: false,
        error: {
          code: 'EXCESSIVE_DISCOUNT',
          message: 'Percentage discount must be less than 100%.',
        },
      };
    }
    const multiplier = new Decimal(1).minus(rawVal.dividedBy(100));
    exactFinalUnit = normal.times(multiplier);
    storedDiscountValue = rawVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  } else if (requestedType === 'fixed_amount') {
    // Option C: Fixed amount off per unit
    if (rawVal.greaterThanOrEqualTo(normal)) {
      return {
        ok: false,
        error: {
          code: 'EXCESSIVE_DISCOUNT',
          message: `Discount amount (₹${rawVal.toFixed(2)}) must be less than the normal selling price (₹${normal.toFixed(2)}).`,
        },
      };
    }
    exactFinalUnit = normal.minus(rawVal);
    storedDiscountValue = rawVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  } else {
    return {
      ok: false,
      error: { code: 'INVALID_DISCOUNT_TYPE', message: `Unsupported discount type: ${requestedType}` },
    };
  }

  if (exactFinalUnit.lessThanOrEqualTo(0)) {
    return {
      ok: false,
      error: { code: 'NEGATIVE_SELLING_PRICE', message: 'Final selling price must be greater than ₹0.' },
    };
  }

  const finalLineTotal = exactFinalUnit.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const discountLineTotal = originalLineTotal.minus(finalLineTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const discountPerUnit = normal.minus(exactFinalUnit);

  return {
    ok: true,
    result: {
      eligible: true,
      discountType: requestedType,
      discountValue: storedDiscountValue,
      normalUnitPrice: normal.toFixed(2),
      finalUnitPrice: formatUnitPrice(exactFinalUnit),
      finalUnitPrice2dp: exactFinalUnit.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      discountPerUnit: formatUnitPrice(discountPerUnit),
      originalLineTotal: originalLineTotal.toFixed(2),
      discountLineTotal: discountLineTotal.greaterThan(0) ? discountLineTotal.toFixed(2) : '0.00',
      finalLineTotal: finalLineTotal.toFixed(2),
    },
  };
}

/**
 * Escapes special regex characters to prevent ReDoS / injection in MongoDB $regex queries.
 */
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export interface BillDiscountResult {
  billDiscountType: DiscountType;
  billDiscountValue: string;
  preBillDiscountTotal: string;
  billDiscountAmount: string;
  finalGrandTotal: string;
}

/**
 * Validates and calculates an overall bill-level discount applied to the post-item-discount subtotal.
 * Supports Option A (fixed_price = New Bill Total), Option B (percentage), Option C (fixed_amount).
 */
export function calculateBillDiscount(
  preBillDiscountTotalStr: string | number,
  discountType: DiscountType = 'none',
  discountValue?: string | number | null
): { ok: true; result: BillDiscountResult } | { ok: false; error: DiscountValidationError } {
  const baseTotal = new Decimal(preBillDiscountTotalStr).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  if (!baseTotal.isFinite() || baseTotal.lessThanOrEqualTo(0)) {
    return {
      ok: false,
      error: { code: 'INVALID_BILL_TOTAL', message: 'Bill total must be greater than ₹0.' },
    };
  }

  const rawVal =
    discountValue !== undefined && discountValue !== null && discountValue !== ''
      ? new Decimal(discountValue)
      : new Decimal(0);

  if (!rawVal.isFinite() || rawVal.isNegative()) {
    return {
      ok: false,
      error: { code: 'INVALID_DISCOUNT', message: 'Bill discount value cannot be negative.' },
    };
  }

  if (discountType === 'none') {
    return {
      ok: true,
      result: {
        billDiscountType: 'none',
        billDiscountValue: '0.00',
        preBillDiscountTotal: baseTotal.toFixed(2),
        billDiscountAmount: '0.00',
        finalGrandTotal: baseTotal.toFixed(2),
      },
    };
  }

  let finalTotal: Decimal;
  let storedVal: string;

  if (discountType === 'fixed_price') {
    if (rawVal.lessThanOrEqualTo(0)) {
      return {
        ok: false,
        error: { code: 'INVALID_DISCOUNT_PRICE', message: 'New bill total must be greater than ₹0.' },
      };
    }
    if (rawVal.greaterThan(baseTotal)) {
      return {
        ok: false,
        error: {
          code: 'DISCOUNT_EXCEEDS_TOTAL',
          message: `New bill total (₹${rawVal.toFixed(2)}) cannot exceed subtotal (₹${baseTotal.toFixed(2)}).`,
        },
      };
    }
    finalTotal = rawVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    storedVal = finalTotal.toFixed(2);
  } else if (discountType === 'percentage') {
    if (rawVal.greaterThanOrEqualTo(100)) {
      return {
        ok: false,
        error: { code: 'EXCESSIVE_DISCOUNT', message: 'Bill percentage discount must be less than 100%.' },
      };
    }
    finalTotal = baseTotal
      .times(new Decimal(1).minus(rawVal.dividedBy(100)))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    storedVal = rawVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  } else if (discountType === 'fixed_amount') {
    if (rawVal.greaterThanOrEqualTo(baseTotal)) {
      return {
        ok: false,
        error: {
          code: 'EXCESSIVE_DISCOUNT',
          message: `Bill discount amount (₹${rawVal.toFixed(2)}) must be less than subtotal (₹${baseTotal.toFixed(2)}).`,
        },
      };
    }
    finalTotal = baseTotal.minus(rawVal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    storedVal = rawVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  } else {
    return {
      ok: false,
      error: { code: 'INVALID_DISCOUNT_TYPE', message: `Unsupported bill discount type: ${discountType}` },
    };
  }

  if (finalTotal.lessThanOrEqualTo(0)) {
    return {
      ok: false,
      error: { code: 'NEGATIVE_BILL_TOTAL', message: 'Final bill total must be greater than ₹0.' },
    };
  }

  const discountAmount = baseTotal.minus(finalTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    ok: true,
    result: {
      billDiscountType: discountType,
      billDiscountValue: storedVal,
      preBillDiscountTotal: baseTotal.toFixed(2),
      billDiscountAmount: discountAmount.greaterThan(0) ? discountAmount.toFixed(2) : '0.00',
      finalGrandTotal: finalTotal.toFixed(2),
    },
  };
}
