export type CustomerType = 'Retailer' | 'Individual' | 'Other';
export type SavedDiscountType = 'fixed_price' | 'percentage' | 'fixed_amount';
export type DiscountType = 'none' | SavedDiscountType;

export interface CustomerDefaultDiscount {
  productId: string;
  productName: string;
  originalSellingPrice: string;
  discountType: SavedDiscountType;
  discountValue: string;
  finalSellingPrice: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Customer {
  _id: string;
  name: string;
  mobile: string;
  email?: string | null;
  address?: string | null;
  gstNumber?: string | null;
  customerType: CustomerType;
  defaultDiscounts: CustomerDefaultDiscount[];
  totalPurchaseAmount: string;
  totalInvoicesCount: number;
  lastPurchaseDate?: string;
  lastInvoiceNumber?: string;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CustomerDiscountHistoryEntry {
  _id: string;
  customerId: string;
  productId: string;
  productName: string;
  action: 'created' | 'updated' | 'removed';
  originalSellingPrice: string;
  discountType: DiscountType;
  discountValue: string;
  finalSellingPrice: string;
  previousDiscount?: {
    discountType: string;
    discountValue: string;
    finalSellingPrice: string;
  } | null;
  reason?: string | null;
  changedBy?: {
    _id: string;
    name: string;
    email: string;
  } | null;
  createdAt: string;
}
