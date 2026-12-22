import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ICustomerDiscountHistory extends Document {
  customerId: mongoose.Types.ObjectId;
  productId: mongoose.Types.ObjectId;
  productName: string;
  action: 'created' | 'updated' | 'removed';
  originalSellingPrice: mongoose.Types.Decimal128;
  discountType: 'fixed_price' | 'percentage' | 'fixed_amount' | 'none';
  discountValue: mongoose.Types.Decimal128;
  finalSellingPrice: mongoose.Types.Decimal128;
  previousDiscount?: {
    discountType: string;
    discountValue: string;
    finalSellingPrice: string;
  } | null;
  reason?: string | null;
  changedBy?: mongoose.Types.ObjectId | null;
  createdAt: Date;
}

const CustomerDiscountHistorySchema = new Schema<ICustomerDiscountHistory>(
  {
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true,
    },
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    productName: {
      type: String,
      required: true,
      trim: true,
    },
    action: {
      type: String,
      enum: ['created', 'updated', 'removed'],
      required: true,
    },
    originalSellingPrice: {
      type: Schema.Types.Decimal128,
      required: true,
    },
    discountType: {
      type: String,
      enum: ['fixed_price', 'percentage', 'fixed_amount', 'none'],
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
    previousDiscount: {
      type: {
        discountType: String,
        discountValue: String,
        finalSellingPrice: String,
      },
      default: null,
      _id: false,
    },
    reason: {
      type: String,
      default: null,
      trim: true,
    },
    changedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: {
      transform(_doc, ret) {
        const r = ret as Record<string, unknown>;
        if (r.originalSellingPrice) r.originalSellingPrice = r.originalSellingPrice.toString();
        if (r.discountValue) r.discountValue = r.discountValue.toString();
        if (r.finalSellingPrice) r.finalSellingPrice = r.finalSellingPrice.toString();
        delete r.__v;
        return r;
      },
    },
  }
);

CustomerDiscountHistorySchema.index({ customerId: 1, createdAt: -1 });

export const CustomerDiscountHistory: Model<ICustomerDiscountHistory> =
  mongoose.models.CustomerDiscountHistory ||
  mongoose.model<ICustomerDiscountHistory>(
    'CustomerDiscountHistory',
    CustomerDiscountHistorySchema,
    'customer_discount_histories'
  );
