import type { DiscountType } from './customer';

export interface InvoiceLine {
  lineNumber: number;
  productId: string;
  productName: string;
  productType?: 'packet' | 'jar' | 'other';
  unit: string;
  quantity: number;
  originalPrice?: string | null;
  discountType?: DiscountType;
  discountValue?: string | null;
  discountPerUnit?: string | null;
  discountAmount?: string | null;
  sellingPrice: string;
  gstRate: number;
  taxableAmount: string;
  cgst: string;
  sgst: string;
  lineTotal: string;
}

export interface Invoice {
  _id: string;
  invoiceNumber: string;
  customerId?: string | null;
  customerName: string;
  customerMobile: string;
  customerAddress?: string | null;
  customerGstNumber?: string | null;
  customerEmail?: string | null;
  status: 'draft' | 'finalized';
  lines: InvoiceLine[];
  subtotalOriginal?: string | null;
  billDiscountType?: DiscountType;
  billDiscountValue?: string | null;
  billDiscountAmount?: string | null;
  totalDiscount?: string | null;
  subtotalTaxable: string;
  totalCgst: string;
  totalSgst: string;
  grandTotal: string;
  amountPaid: string;
  outstandingAmount: string;
  idempotencyKey?: string | null;
  billedBy: {
    _id: string;
    name: string;
    email: string;
  };
  invoicedAt: string;
  createdAt: string;
}

export interface CartItem {
  productId: string;
  name: string;
  productType: 'packet' | 'jar' | 'other';
  unit: string;
  originalPrice: string; // Normal product selling price (base for all discount calculations)
  sellingPrice: string; // Effective unit price after discount
  discountType: DiscountType;
  discountValue: string;
  discountSource: 'none' | 'saved' | 'override';
  saveAsDefault: boolean;
  gstRate: number | null;
  quantity: number;
  availableStock: number;
}
