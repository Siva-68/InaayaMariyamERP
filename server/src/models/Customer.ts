import mongoose, { Schema, Document, Model } from 'mongoose';

export type CustomerType = 'Retailer' | 'Individual' | 'Other';
export type SavedDiscountType = 'fixed_price' | 'percentage' | 'fixed_amount';

export interface ICustomerDefaultDiscount {
  productId: mongoose.Types.ObjectId;
  productName: string;
  originalSellingPrice: mongoose.Types.Decimal128;
  discountType: SavedDiscountType;
  discountValue: mongoose.Types.Decimal128;
  finalSellingPrice: mongoose.Types.Decimal128;
  createdAt: Date;
  updatedAt: Date;
}

export interface ICustomer extends Document {
  name: string;
  mobile: string;
  email?: string | null;
  address?: string | null;
  gstNumber?: string | null;
  customerType: CustomerType;
  defaultDiscounts: ICustomerDefaultDiscount[];
  totalPurchaseAmount: mongoose.Types.Decimal128;
  totalInvoicesCount: number;
  lastPurchaseDate: Date;
  lastInvoiceNumber: string;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const CustomerDefaultDiscountSchema = new Schema<ICustomerDefaultDiscount>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    productName: {
      type: String,
      required: true,
      trim: true,
    },
    originalSellingPrice: {
      type: Schema.Types.Decimal128,
      required: true,
    },
    discountType: {
      type: String,
      enum: ['fixed_price', 'percentage', 'fixed_amount'],
      required: true,
    },
    discountValue: {
      type: Schema.Types.Decimal128,
      required: true,
    },
    finalSellingPrice: {
      type: Schema.Types.Decimal128,
      required: true,
    },
  },
  {
    timestamps: true,
    _id: false,
  }
);

const CustomerSchema = new Schema<ICustomer>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    mobile: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    email: {
      type: String,
      default: null,
      trim: true,
    },
    address: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    gstNumber: {
      type: String,
      default: null,
      trim: true,
      uppercase: true,
    },
    customerType: {
      type: String,
      enum: ['Retailer', 'Individual', 'Other'],
      default: 'Individual',
      index: true,
    },
    defaultDiscounts: {
      type: [CustomerDefaultDiscountSchema],
      default: [],
    },
    totalPurchaseAmount: {
      type: Schema.Types.Decimal128,
      required: true,
      default: () => mongoose.Types.Decimal128.fromString('0.00'),
    },
    totalInvoicesCount: {
      type: Number,
      required: true,
      default: 0,
    },
    lastPurchaseDate: {
      type: Date,
      default: Date.now,
    },
    lastInvoiceNumber: {
      type: String,
      default: '',
      trim: true,
    },
    notes: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'customers',
    toJSON: {
      transform(_doc, ret) {
        const r = ret as Record<string, unknown>;
        if (r.totalPurchaseAmount) {
          r.totalPurchaseAmount = r.totalPurchaseAmount.toString();
        }
        if (Array.isArray(r.defaultDiscounts)) {
          r.defaultDiscounts = r.defaultDiscounts.map((d: Record<string, unknown>) => ({
            ...d,
            originalSellingPrice: d.originalSellingPrice ? d.originalSellingPrice.toString() : '0.00',
            discountValue: d.discountValue ? d.discountValue.toString() : '0.00',
            finalSellingPrice: d.finalSellingPrice ? d.finalSellingPrice.toString() : '0.00',
          }));
        }
        delete r.__v;
        return r;
      },
    },
  }
);

CustomerSchema.index({ gstNumber: 1 }, { sparse: true });
CustomerSchema.index({ lastPurchaseDate: -1 });
CustomerSchema.index({ name: 'text', address: 'text', mobile: 'text' });

export function serializeCustomer(c: Record<string, unknown>): Record<string, unknown> {
  const defaultDiscounts = Array.isArray(c.defaultDiscounts)
    ? c.defaultDiscounts.map((d: Record<string, unknown>) => ({
        ...d,
        productId: d.productId ? String(d.productId) : '',
        originalSellingPrice: d.originalSellingPrice ? String(d.originalSellingPrice) : '0.00',
        discountValue: d.discountValue ? String(d.discountValue) : '0.00',
        finalSellingPrice: d.finalSellingPrice ? String(d.finalSellingPrice) : '0.00',
      }))
    : [];

  return {
    ...c,
    address: (c.address as string) || '',
    gstNumber: (c.gstNumber as string) || '',
    customerType: (c.customerType as CustomerType) || 'Individual',
    defaultDiscounts,
    totalPurchaseAmount: c.totalPurchaseAmount ? String(c.totalPurchaseAmount) : '0.00',
    totalInvoicesCount: Number(c.totalInvoicesCount || 0),
  };
}

export const Customer: Model<ICustomer> =
  mongoose.models.Customer || mongoose.model<ICustomer>('Customer', CustomerSchema);
