import type { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Customer, serializeCustomer } from '../models/Customer';
import { CustomerDiscountHistory } from '../models/CustomerDiscountHistory';
import { Product } from '../models/Product';
import { Invoice } from '../models/Invoice';
import { AuditLog } from '../models/AuditLog';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import {
  calculateLineDiscount,
  escapeRegex,
  INDIAN_MOBILE_REGEX,
  GSTIN_REGEX,
  isPacketProduct,
  type SavedDiscountType,
} from '../utils/discount';

const optionalGstSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v === '' || GSTIN_REGEX.test(v), {
    message: 'Invalid GSTIN format (expected 15-character GSTIN, e.g., 33BEWPA6233E1ZO)',
  })
  .optional()
  .nullable();

const optionalAddressSchema = z.string().trim().max(300, 'Address is too long').optional().nullable();

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Customer name must be at least 2 characters').max(150),
  mobile: z
    .string({ required_error: 'Mobile number is mandatory' })
    .trim()
    .regex(INDIAN_MOBILE_REGEX, 'Please enter a valid 10-digit Indian mobile number starting with 6-9'),
  email: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: 'Please enter a valid email address',
    })
    .optional()
    .nullable(),
  address: optionalAddressSchema,
  gstNumber: optionalGstSchema,
  customerType: z.enum(['Retailer', 'Individual', 'Other']).default('Individual'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const updateCustomerSchema = createCustomerSchema.partial();

export const upsertCustomerDiscountSchema = z.object({
  productId: z.string().min(1, 'Product ID is required'),
  discountType: z.enum(['fixed_price', 'percentage', 'fixed_amount']),
  discountValue: z.union([
    z.string().regex(/^\d+(\.\d{1,3})?$/, 'Invalid discount value format'),
    z.number().nonnegative('Discount value cannot be negative'),
  ]),
  reason: z.string().trim().max(250).optional().nullable(),
});

/**
 * Helper to validate Mongo ObjectId safely.
 */
function ensureValidObjectId(id: string | string[], label: string): mongoose.Types.ObjectId {
  const raw = Array.isArray(id) ? id[0] : id;
  if (!raw || !mongoose.Types.ObjectId.isValid(raw)) {
    throw createError(`Invalid ${label}`, 400, 'INVALID_ID');
  }
  return new mongoose.Types.ObjectId(raw);
}

/**
 * GET /api/customers/search?q=<query>
 * Smart debounced autocomplete search across name, mobile, address, and GSTIN.
 */
export async function searchCustomers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const raw = ((req.query.q as string) || '').trim();
    if (!raw || raw.length < 2) {
      res.status(200).json({ success: true, data: { customers: [] } });
      return;
    }

    const safe = escapeRegex(raw);
    const regex = new RegExp(safe, 'i');

    const customers = await Customer.find({
      $or: [
        { name: regex },
        { mobile: regex },
        { address: regex },
        { gstNumber: regex },
      ],
    })
      .sort({ lastPurchaseDate: -1, updatedAt: -1 })
      .limit(10)
      .lean();

    res.status(200).json({
      success: true,
      data: {
        customers: customers.map((c) => serializeCustomer(c as unknown as Record<string, unknown>)),
      },
    });
  } catch (err) {
    logger.error('Error searching customers', { error: err });
    next(err);
  }
}

/**
 * GET /api/customers/lookup?mobile=9698603288
 * Fast exact mobile lookup (backward compatible).
 */
export async function lookupCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const mobile = req.query.mobile as string | undefined;
    if (!mobile || mobile.trim().length < 4) {
      res.status(200).json({ success: true, data: { customer: null } });
      return;
    }

    const cleaned = mobile.trim().replace(/\D/g, '');
    const customer = await Customer.findOne({ mobile: cleaned }).lean();

    res.status(200).json({
      success: true,
      data: {
        customer: customer
          ? serializeCustomer(customer as unknown as Record<string, unknown>)
          : null,
      },
    });
  } catch (err) {
    logger.error('Error looking up customer', { error: err });
    next(err);
  }
}

/**
 * GET /api/customers
 * Paginated list of customers with search & type filter.
 */
export async function listCustomers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit as string, 10) || 50));
    const skip = (page - 1) * limit;

    const search = req.query.search as string | undefined;
    const customerType = req.query.customerType as string | undefined;
    const query: Record<string, unknown> = {};

    if (search && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { name: regex },
        { mobile: regex },
        { address: regex },
        { gstNumber: regex },
      ];
    }

    if (customerType && ['Retailer', 'Individual', 'Other'].includes(customerType)) {
      query.customerType = customerType;
    }

    const [customers, total] = await Promise.all([
      Customer.find(query)
        .sort({ lastPurchaseDate: -1, updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Customer.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: {
        customers: customers.map((c) => serializeCustomer(c as unknown as Record<string, unknown>)),
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    });
  } catch (err) {
    logger.error('Error listing customers', { error: err });
    next(err);
  }
}

/**
 * GET /api/customers/:id
 * Full customer profile with defaultDiscounts, recent billing history, and discount history.
 */
export async function getCustomerById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = ensureValidObjectId(req.params.id, 'customer ID');
    const customer = await Customer.findById(id).lean();
    if (!customer) {
      return next(createError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }

    const [invoices, discountHistory] = await Promise.all([
      Invoice.find({
        $or: [{ customerId: id }, { customerMobile: customer.mobile }],
      })
        .sort({ invoicedAt: -1 })
        .limit(50)
        .populate('billedBy', 'name email'),
      CustomerDiscountHistory.find({ customerId: id })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('changedBy', 'name email'),
    ]);

    res.status(200).json({
      success: true,
      data: {
        customer: serializeCustomer(customer as unknown as Record<string, unknown>),
        invoices: invoices.map((i) => i.toJSON()),
        discountHistory: discountHistory.map((h) => h.toJSON()),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/customers
 * Create a new customer record (duplicate mobile prevented).
 */
export async function createCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = req.body;
    const cleanedMobile = String(data.mobile).trim();

    const existing = await Customer.findOne({ mobile: cleanedMobile }).lean();
    if (existing) {
      return next(
        createError(
          `A customer with mobile number ${cleanedMobile} already exists (${existing.name}).`,
          409,
          'DUPLICATE_CUSTOMER'
        )
      );
    }

    const customer = await Customer.create({
      name: data.name,
      mobile: cleanedMobile,
      email: data.email ? String(data.email).trim() : null,
      address: data.address ? String(data.address).trim() : null,
      gstNumber: data.gstNumber ? String(data.gstNumber).trim().toUpperCase() : null,
      customerType: data.customerType || 'Individual',
      notes: data.notes ? String(data.notes).trim() : null,
      defaultDiscounts: [],
      totalPurchaseAmount: mongoose.Types.Decimal128.fromString('0.00'),
      totalInvoicesCount: 0,
    });

    await AuditLog.create({
      actorId: req.session.userId,
      actorEmail: req.session.email,
      actorRole: req.session.role,
      action: 'customer.created',
      entity: 'customer',
      entityId: customer._id,
      after: {
        name: customer.name,
        mobile: customer.mobile,
        address: customer.address,
        gstNumber: customer.gstNumber,
        customerType: customer.customerType,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(201).json({
      success: true,
      data: {
        customer: serializeCustomer(customer.toJSON() as unknown as Record<string, unknown>),
      },
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) {
      return next(createError('A customer with this mobile number already exists.', 409, 'DUPLICATE_CUSTOMER'));
    }
    next(err);
  }
}

/**
 * PATCH /api/customers/:id
 * Edit customer information (authorized users: admin & billing_operator for basic info, duplicate mobile blocked).
 */
export async function updateCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = ensureValidObjectId(req.params.id, 'customer ID');
    const updates = req.body;

    const customer = await Customer.findById(id);
    if (!customer) {
      return next(createError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }

    const before = {
      name: customer.name,
      mobile: customer.mobile,
      address: customer.address,
      gstNumber: customer.gstNumber,
      customerType: customer.customerType,
    };

    if (updates.mobile !== undefined && updates.mobile !== customer.mobile) {
      const dup = await Customer.findOne({ mobile: updates.mobile, _id: { $ne: id } }).lean();
      if (dup) {
        return next(
          createError(
            `Another customer (${dup.name}) already uses mobile number ${updates.mobile}.`,
            409,
            'DUPLICATE_CUSTOMER'
          )
        );
      }
      customer.mobile = updates.mobile;
    }

    if (updates.name !== undefined) customer.name = updates.name;
    if (updates.email !== undefined) customer.email = updates.email ? String(updates.email).trim() : null;
    if (updates.address !== undefined) customer.address = updates.address ? String(updates.address).trim() : null;
    if (updates.gstNumber !== undefined) {
      customer.gstNumber = updates.gstNumber ? String(updates.gstNumber).trim().toUpperCase() : null;
    }
    if (updates.customerType !== undefined) customer.customerType = updates.customerType;
    if (updates.notes !== undefined) customer.notes = updates.notes ? String(updates.notes).trim() : null;

    await customer.save();

    await AuditLog.create({
      actorId: req.session.userId,
      actorEmail: req.session.email,
      actorRole: req.session.role,
      action: 'customer.updated',
      entity: 'customer',
      entityId: customer._id,
      before,
      after: {
        name: customer.name,
        mobile: customer.mobile,
        address: customer.address,
        gstNumber: customer.gstNumber,
        customerType: customer.customerType,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(200).json({
      success: true,
      data: {
        customer: serializeCustomer(customer.toJSON() as unknown as Record<string, unknown>),
      },
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) {
      return next(createError('Another customer already uses this mobile number.', 409, 'DUPLICATE_CUSTOMER'));
    }
    next(err);
  }
}

/**
 * PUT /api/customers/:id/discounts
 * Admin only: Add or update a saved customer-specific discount for a PACKET product.
 * Strictly blocks Jar / non-packet products.
 */
export async function upsertCustomerDiscount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = ensureValidObjectId(req.params.id, 'customer ID');
    const productId = ensureValidObjectId(req.body.productId, 'product ID');
    const discountType = req.body.discountType as SavedDiscountType;
    const discountValue = req.body.discountValue;
    const reason = (req.body.reason as string | undefined) || null;

    const [customer, product] = await Promise.all([
      Customer.findById(customerId),
      Product.findById(productId),
    ]);

    if (!customer) {
      return next(createError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }
    if (!product) {
      return next(createError('Product not found', 404, 'PRODUCT_NOT_FOUND'));
    }

    if (!isPacketProduct(product)) {
      return next(
        createError(
          `Discounts cannot be configured for "${product.name}" because it is not a packet product.`,
          422,
          'DISCOUNT_NOT_ALLOWED_FOR_JAR'
        )
      );
    }

    const calc = calculateLineDiscount({
      normalPrice: product.sellingPrice.toString(),
      quantity: 1,
      productType: product.productType,
      packType: product.packType,
      category: product.category,
      discountType,
      discountValue,
    });

    if (!calc.ok) {
      return next(createError(calc.error.message, 422, calc.error.code));
    }

    const existingIdx = customer.defaultDiscounts.findIndex(
      (d) => d.productId.toString() === productId.toString()
    );

    const now = new Date();
    const previousSnapshot =
      existingIdx >= 0
        ? {
          discountType: customer.defaultDiscounts[existingIdx].discountType,
          discountValue: customer.defaultDiscounts[existingIdx].discountValue.toString(),
          finalSellingPrice: customer.defaultDiscounts[existingIdx].finalSellingPrice.toString(),
        }
        : null;

    const entry = {
      productId: product._id as mongoose.Types.ObjectId,
      productName: product.name,
      originalSellingPrice: mongoose.Types.Decimal128.fromString(calc.result.normalUnitPrice),
      discountType: discountType,
      discountValue: mongoose.Types.Decimal128.fromString(calc.result.discountValue),
      finalSellingPrice: mongoose.Types.Decimal128.fromString(calc.result.finalUnitPrice),
      createdAt: existingIdx >= 0 ? customer.defaultDiscounts[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      customer.defaultDiscounts[existingIdx] = entry;
    } else {
      customer.defaultDiscounts.push(entry);
    }

    await customer.save();

    await CustomerDiscountHistory.create({
      customerId: customer._id,
      productId: product._id,
      productName: product.name,
      action: existingIdx >= 0 ? 'updated' : 'created',
      originalSellingPrice: entry.originalSellingPrice,
      discountType: entry.discountType,
      discountValue: entry.discountValue,
      finalSellingPrice: entry.finalSellingPrice,
      previousDiscount: previousSnapshot,
      reason: reason || (existingIdx >= 0 ? 'Updated customer discount' : 'Configured customer discount'),
      changedBy: req.session.userId,
    });

    await AuditLog.create({
      actorId: req.session.userId,
      actorEmail: req.session.email,
      actorRole: req.session.role,
      action: existingIdx >= 0 ? 'customer.discount_updated' : 'customer.discount_created',
      entity: 'customer',
      entityId: customer._id,
      before: previousSnapshot || undefined,
      after: {
        productId: product._id.toString(),
        productName: product.name,
        discountType: entry.discountType,
        discountValue: calc.result.discountValue,
        finalSellingPrice: calc.result.finalUnitPrice,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(200).json({
      success: true,
      data: {
        customer: serializeCustomer(customer.toJSON() as unknown as Record<string, unknown>),
        discount: {
          productId: product._id.toString(),
          productName: product.name,
          originalSellingPrice: calc.result.normalUnitPrice,
          discountType: entry.discountType,
          discountValue: calc.result.discountValue,
          finalSellingPrice: calc.result.finalUnitPrice,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/customers/:id/discounts/:productId
 * Admin only: Remove a saved customer-specific discount.
 */
export async function removeCustomerDiscount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = ensureValidObjectId(req.params.id, 'customer ID');
    const productId = ensureValidObjectId(req.params.productId, 'product ID');

    const customer = await Customer.findById(customerId);
    if (!customer) {
      return next(createError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }

    const idx = customer.defaultDiscounts.findIndex(
      (d) => d.productId.toString() === productId.toString()
    );
    if (idx === -1) {
      return next(createError('Saved discount not found for this product', 404, 'DISCOUNT_NOT_FOUND'));
    }

    const removed = customer.defaultDiscounts[idx];
    customer.defaultDiscounts.splice(idx, 1);
    await customer.save();

    await CustomerDiscountHistory.create({
      customerId: customer._id,
      productId: removed.productId,
      productName: removed.productName,
      action: 'removed',
      originalSellingPrice: removed.originalSellingPrice,
      discountType: 'none',
      discountValue: mongoose.Types.Decimal128.fromString('0.00'),
      finalSellingPrice: removed.originalSellingPrice,
      previousDiscount: {
        discountType: removed.discountType,
        discountValue: removed.discountValue.toString(),
        finalSellingPrice: removed.finalSellingPrice.toString(),
      },
      reason: 'Discount removed by admin',
      changedBy: req.session.userId,
    });

    await AuditLog.create({
      actorId: req.session.userId,
      actorEmail: req.session.email,
      actorRole: req.session.role,
      action: 'customer.discount_removed',
      entity: 'customer',
      entityId: customer._id,
      before: {
        productId: removed.productId.toString(),
        productName: removed.productName,
        discountType: removed.discountType,
        discountValue: removed.discountValue.toString(),
        finalSellingPrice: removed.finalSellingPrice.toString(),
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(200).json({
      success: true,
      data: {
        customer: serializeCustomer(customer.toJSON() as unknown as Record<string, unknown>),
        message: `Removed saved discount for ${removed.productName}.`,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/customers/:id/discount-history
 */
export async function getCustomerDiscountHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = ensureValidObjectId(req.params.id, 'customer ID');
    const history = await CustomerDiscountHistory.find({ customerId })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('changedBy', 'name email');

    res.status(200).json({
      success: true,
      data: {
        history: history.map((h) => h.toJSON()),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/customers/:id/invoices
 */
export async function getCustomerInvoices(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = ensureValidObjectId(req.params.id, 'customer ID');
    const customer = await Customer.findById(customerId).lean();
    if (!customer) {
      return next(createError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }

    const invoices = await Invoice.find({
      $or: [{ customerId }, { customerMobile: customer.mobile }],
    })
      .sort({ invoicedAt: -1 })
      .limit(100)
      .populate('billedBy', 'name email');

    res.status(200).json({
      success: true,
      data: {
        invoices: invoices.map((i) => i.toJSON()),
      },
    });
  } catch (err) {
    next(err);
  }
}
