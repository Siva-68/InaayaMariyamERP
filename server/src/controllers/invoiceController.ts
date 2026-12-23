import type { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Decimal from 'decimal.js';
import { Product } from '../models/Product';
import { Invoice } from '../models/Invoice';
import { Payment } from '../models/Payment';
import { Customer } from '../models/Customer';
import { CustomerDiscountHistory } from '../models/CustomerDiscountHistory';
import { StockMovement } from '../models/StockMovement';
import { AuditLog } from '../models/AuditLog';
import { getNextInvoiceNumber } from '../models/InvoiceCounter';
import { isReplicaSetCapable } from '../config/db';
import { calculateInvoiceTotals } from '../utils/money';
import {
  calculateLineDiscount,
  calculateBillDiscount,
  isPacketProduct,
  resolveProductType,
  INDIAN_MOBILE_REGEX,
  type DiscountType,
  type SavedDiscountType,
} from '../utils/discount';
import { generateInvoicePdf, DEFAULT_BUSINESS_DETAILS, PdfFontStyle } from '../services/pdfService';
import { dispatchInvoiceNotifications, getWhatsAppShareUrls } from '../services/notificationService';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

export const createInvoiceSchema = z.object({
  idempotencyKey: z.string().uuid('Idempotency key must be a valid UUID').optional(),
  customerId: z.string().trim().nullable().optional(),
  customerName: z.string().min(2, 'Customer name must be at least 2 characters').trim(),
  customerMobile: z
    .string({ required_error: 'Customer mobile number is mandatory' })
    .trim()
    .regex(INDIAN_MOBILE_REGEX, 'Please enter a valid 10-digit Indian mobile number'),
  customerAddress: z.string().trim().max(300).nullable().optional(),
  customerGstNumber: z
    .string()
    .trim()
    .max(50, 'GST number is too long')
    .transform((v) => v.toUpperCase())
    .nullable()
    .optional(),
  customerType: z.enum(['Retailer', 'Individual', 'Other']).optional(),
  customerEmail: z.string().email().trim().nullable().optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1, 'Product ID is required'),
        quantity: z.number().int().positive('Quantity must be at least 1'),
        sellingPrice: z.string().regex(/^\d+(\.\d{1,3})?$/, 'Invalid price format').optional(),
        discountType: z.enum(['none', 'fixed_price', 'percentage', 'fixed_amount']).optional(),
        discountValue: z
          .union([z.string().regex(/^\d+(\.\d{1,3})?$/), z.number().nonnegative()])
          .nullable()
          .optional(),
        saveAsDefault: z.boolean().optional(),
      })
    )
    .min(1, 'At least one product line is required'),
  billDiscount: z
    .object({
      type: z.enum(['none', 'fixed_price', 'percentage', 'fixed_amount']).default('none'),
      value: z
        .union([z.string().regex(/^\d+(\.\d{1,3})?$/), z.number().nonnegative()])
        .nullable()
        .optional(),
    })
    .optional(),
  payment: z.object({
    method: z.enum(['cash', 'upi', 'split']),
    cashAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
    upiAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
    upiReference: z.string().trim().nullable().optional(),
    note: z.string().trim().nullable().optional(),
  }),
});

export const addPaymentSchema = z.object({
  method: z.enum(['cash', 'upi', 'split']),
  cashAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
  upiAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
  upiReference: z.string().trim().nullable().optional(),
  note: z.string().trim().nullable().optional(),
});

/**
 * POST /api/invoices
 * Core Billing endpoint: creates invoice, deducts stock, records payment, and writes movements atomically.
 */
export async function createInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  const {
    idempotencyKey,
    customerId,
    customerName,
    customerMobile,
    customerAddress,
    customerGstNumber,
    customerType,
    customerEmail,
    lines,
    billDiscount,
    payment,
  } = req.body;

  try {
    // 1. Idempotency guard: Return existing invoice if previously finalized
    if (idempotencyKey) {
      const existing = await Invoice.findOne({ idempotencyKey });
      if (existing) {
        logger.info(`Idempotent request detected for key: ${idempotencyKey}. Returning existing invoice ${existing.invoiceNumber}`);
        res.status(200).json({
          success: true,
          data: {
            invoice: existing.toJSON(),
            idempotentReplay: true,
          },
        });
        return;
      }
    }

    // 1b. Look up existing customer profile (by ID or mobile) to load saved discounts
    let existingCustomer = null;
    if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
      existingCustomer = await Customer.findById(customerId);
    }
    if (!existingCustomer) {
      existingCustomer = await Customer.findOne({ mobile: customerMobile });
    }

    // 2. Fetch and validate all products in the cart
    const productIds = lines.map((l: { productId: string }) => l.productId);
    const uniqueProductIds = Array.from(new Set(productIds));
    for (const pid of uniqueProductIds) {
      if (!mongoose.Types.ObjectId.isValid(pid as string)) {
        return next(createError(`Invalid product ID: ${pid}`, 400, 'INVALID_PRODUCT_ID'));
      }
    }
    const products = await Product.find({ _id: { $in: uniqueProductIds } });

    if (products.length !== uniqueProductIds.length) {
      return next(createError('One or more products in the cart could not be found', 404, 'PRODUCT_NOT_FOUND'));
    }

    const productMap = new Map<string, (typeof products)[0]>();
    for (const p of products) {
      productMap.set(p._id.toString(), p);
    }

    const isAdmin = req.session.role === 'admin';

    // 3. Strict business invariant validations: Active status, Packet-Only Discounts, Server Price & Discount Verification
    const itemsForCalculation: Array<{
      product: (typeof products)[0];
      productType: 'packet' | 'jar' | 'other';
      quantity: number;
      normalPrice: string;
      unitPrice: string;
      discountType: DiscountType;
      discountValue: string;
      discountPerUnit: string;
      originalLineTotal: string;
      discountLineTotal: string;
      finalLineTotal: string;
      gstRate: number;
      saveAsDefault: boolean;
    }> = [];

    let subtotalOriginal = new Decimal(0);
    let totalDiscount = new Decimal(0);

    for (const line of lines) {
      const p = productMap.get(line.productId)!;

      if (!p.isActive) {
        return next(createError(`Product "${p.name}" is inactive and cannot be billed`, 422, 'PRODUCT_INACTIVE'));
      }

      // Check current stock availability
      if (p.stock < line.quantity) {
        return next(
          createError(
            `Insufficient stock for "${p.name}". Available: ${p.stock}, Requested: ${line.quantity}`,
            422,
            'INSUFFICIENT_STOCK'
          )
        );
      }

      // Determine effective GST rate (from product.gstRate or sum of cgstRate + sgstRate, default 5%)
      let effectiveGst = p.gstRate;
      if (effectiveGst === null || effectiveGst === undefined) {
        if (p.cgstRate !== undefined && p.cgstRate !== null && p.sgstRate !== undefined && p.sgstRate !== null) {
          effectiveGst = Number(p.cgstRate) + Number(p.sgstRate);
        } else {
          effectiveGst = 5.0; // default 2.5% CGST + 2.5% SGST
        }
      }

      const normalPrice = p.sellingPrice.toString();
      const prodType = resolveProductType(p);
      const isPacket = isPacketProduct(p);

      // Look up any saved customer discount for this product
      const savedDiscount = existingCustomer?.defaultDiscounts?.find(
        (d) => d.productId.toString() === p._id.toString()
      );

      let effectiveDiscountType: DiscountType = 'none';
      let effectiveDiscountValue: string | number = 0;
      const shouldSaveDefault = Boolean(line.saveAsDefault);

      if (shouldSaveDefault && !isAdmin) {
        return next(
          createError(
            'Only administrators are authorized to save or modify permanent customer discounts.',
            403,
            'FORBIDDEN'
          )
        );
      }

      const hasExplicitDiscountField = line.discountType !== undefined;

      if (!isPacket) {
        // JAR / Non-Packet: NEVER allow discounts even if frontend is bypassed!
        if (hasExplicitDiscountField && line.discountType !== 'none' && Number(line.discountValue || 0) > 0) {
          return next(
            createError(
              `Discounts are not allowed for "${p.name}" because it is a ${prodType} product. Only packet items are eligible for discounts.`,
              422,
              'DISCOUNT_NOT_ALLOWED_FOR_JAR'
            )
          );
        }
        if (shouldSaveDefault) {
          return next(
            createError(
              `Cannot save a customer discount for "${p.name}" because it is not a packet product.`,
              422,
              'DISCOUNT_NOT_ALLOWED_FOR_JAR'
            )
          );
        }
        // Reject tampered selling price on Jar product
        if (
          line.sellingPrice !== undefined &&
          new Decimal(normalPrice).toFixed(2) !== new Decimal(line.sellingPrice).toFixed(2)
        ) {
          return next(
            createError(
              `Price mismatch for "${p.name}". Jar items cannot be discounted (Server price: ₹${normalPrice}, Sent: ₹${line.sellingPrice}).`,
              422,
              'DISCOUNT_NOT_ALLOWED_FOR_JAR'
            )
          );
        }
        effectiveDiscountType = 'none';
        effectiveDiscountValue = 0;
      } else {
        // PACKET product discount priority:
        // 1. Explicit override sent by client (admin only if different from saved discount)
        // 2. Saved customer discount for this product
        // 3. Normal selling price (no discount)
        if (hasExplicitDiscountField) {
          const reqType: DiscountType = line.discountType;
          const reqVal = line.discountValue ?? 0;

          const matchesSaved = savedDiscount
            ? reqType === savedDiscount.discountType &&
              new Decimal(reqVal || 0).equals(new Decimal(savedDiscount.discountValue.toString()))
            : reqType === 'none' || new Decimal(reqVal || 0).isZero();

          if (!matchesSaved && !isAdmin) {
            return next(
              createError(
                'Only administrators are authorized to override packet discounts during billing.',
                403,
                'FORBIDDEN'
              )
            );
          }

          effectiveDiscountType = reqType;
          effectiveDiscountValue = reqVal;
        } else if (savedDiscount) {
          effectiveDiscountType = savedDiscount.discountType;
          effectiveDiscountValue = savedDiscount.discountValue.toString();
        } else if (
          line.sellingPrice !== undefined &&
          new Decimal(normalPrice).toFixed(2) !== new Decimal(line.sellingPrice).toFixed(2)
        ) {
          // Legacy client sent mismatched price with no discount specification -> block tampering
          return next(
            createError(
              `Price mismatch for "${p.name}". Server price is ₹${normalPrice}, but client sent ₹${line.sellingPrice}. Please refresh your cart.`,
              422,
              'PRICE_CHANGED'
            )
          );
        }
      }

      // Compute & validate discount strictly against normalPrice (NO double discounts!)
      const discountEval = calculateLineDiscount({
        normalPrice,
        quantity: line.quantity,
        productType: prodType,
        packType: p.packType,
        category: p.category,
        discountType: effectiveDiscountType,
        discountValue: effectiveDiscountValue,
      });

      if (!discountEval.ok) {
        return next(createError(discountEval.error.message, 422, discountEval.error.code));
      }

      const dRes = discountEval.result;

      // Verify submitted sellingPrice if provided and client also specified an explicit discount
      if (hasExplicitDiscountField && line.sellingPrice !== undefined) {
        const sentPrice = new Decimal(line.sellingPrice);
        const calc2dp = new Decimal(dRes.finalUnitPrice2dp);
        const calcExact = new Decimal(dRes.finalUnitPrice);
        if (
          sentPrice.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).minus(calc2dp).abs().greaterThan('0.01') &&
          sentPrice.minus(calcExact).abs().greaterThan('0.01')
        ) {
          return next(
            createError(
              `Calculated price mismatch for "${p.name}". Expected ₹${dRes.finalUnitPrice}, received ₹${line.sellingPrice}.`,
              422,
              'PRICE_CHANGED'
            )
          );
        }
      }

      subtotalOriginal = subtotalOriginal.plus(dRes.originalLineTotal);
      totalDiscount = totalDiscount.plus(dRes.discountLineTotal);

      itemsForCalculation.push({
        product: p,
        productType: prodType,
        quantity: line.quantity,
        normalPrice: dRes.normalUnitPrice,
        unitPrice: dRes.finalUnitPrice,
        discountType: dRes.discountType,
        discountValue: dRes.discountValue,
        discountPerUnit: dRes.discountPerUnit,
        originalLineTotal: dRes.originalLineTotal,
        discountLineTotal: dRes.discountLineTotal,
        finalLineTotal: dRes.finalLineTotal,
        gstRate: effectiveGst,
        saveAsDefault: shouldSaveDefault && isPacket && isAdmin,
      });
    }

    // 4. Safe Financial Totals calculation using decimal.js (with exact line total overrides for fractional prices like 35.625 * 20 = 712.50)
    const totals = calculateInvoiceTotals(
      itemsForCalculation.map((i) => ({
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        gstRate: i.gstRate,
        lineTotalOverride: i.finalLineTotal,
      }))
    );

    // 4b. Optional Overall Bill-Level Discount (Admin only)
    const reqBillDiscType: DiscountType = billDiscount?.type || 'none';
    const reqBillDiscValue = billDiscount?.value ?? 0;

    if (reqBillDiscType !== 'none' && Number(reqBillDiscValue) > 0 && !isAdmin) {
      return next(
        createError(
          'Only administrators are authorized to apply a discount on the total bill.',
          403,
          'FORBIDDEN'
        )
      );
    }

    const billDiscEval = calculateBillDiscount(totals.grandTotal, reqBillDiscType, reqBillDiscValue);
    if (!billDiscEval.ok) {
      return next(createError(billDiscEval.error.message, 422, billDiscEval.error.code));
    }

    const billDiscRes = billDiscEval.result;
    const preBillTotal = new Decimal(billDiscRes.preBillDiscountTotal);
    const billDiscAmt = new Decimal(billDiscRes.billDiscountAmount);
    const grandTotal = new Decimal(billDiscRes.finalGrandTotal);

    // Proportionally adjust taxable / CGST / SGST when a bill-level discount is applied
    // so subtotalTaxable + totalCgst + totalSgst === grandTotal exactly with zero paise drift
    let finalSubtotalTaxable = new Decimal(totals.subtotalTaxable);
    let finalTotalCgst = new Decimal(totals.totalCgst);
    let finalTotalSgst = new Decimal(totals.totalSgst);

    if (billDiscAmt.greaterThan(0) && preBillTotal.greaterThan(0)) {
      const ratio = grandTotal.dividedBy(preBillTotal);
      finalSubtotalTaxable = new Decimal(totals.subtotalTaxable)
        .times(ratio)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const remainingTax = grandTotal.minus(finalSubtotalTaxable);
      finalTotalCgst = remainingTax.dividedBy(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      finalTotalSgst = remainingTax.minus(finalTotalCgst).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    const combinedTotalDiscount = totalDiscount.plus(billDiscAmt);

    // 5. Payment breakdown calculation
    const cash = new Decimal(payment.cashAmount || '0.00');
    const upi = new Decimal(payment.upiAmount || '0.00');
    let amountPaid: Decimal;

    if (payment.method === 'cash') {
      amountPaid = cash;
    } else if (payment.method === 'upi') {
      amountPaid = upi;
    } else {
      amountPaid = cash.plus(upi);
    }

    const outstandingAmount = grandTotal.minus(amountPaid).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (amountPaid.greaterThan(grandTotal)) {
      return next(
        createError(
          `Payment amount (₹${amountPaid.toFixed(2)}) cannot exceed grand total (₹${grandTotal.toFixed(2)})`,
          422,
          'PAYMENT_EXCEEDS_TOTAL'
        )
      );
    }

    // 6. Execute atomic operations
    const replicaSet = isReplicaSetCapable();
    const session = replicaSet ? await mongoose.startSession() : null;

    try {
      if (session) {
        session.startTransaction();
      }

      // Allocate server-generated sequential invoice number
      const invoiceNumber = await getNextInvoiceNumber(session || undefined);

      // Record / Update Customer record in separate 'customers' collection first so we can link customerId
      const grandTotalDec = grandTotal;
      let customerDoc = existingCustomer;
      const cleanedAddress = customerAddress !== undefined ? (customerAddress ? String(customerAddress).trim() : null) : undefined;
      const cleanedGst = customerGstNumber !== undefined ? (customerGstNumber ? String(customerGstNumber).trim().toUpperCase() : null) : undefined;

      if (customerDoc) {
        customerDoc.name = customerName;
        if (customerEmail) customerDoc.email = customerEmail;
        if (cleanedAddress !== undefined && cleanedAddress !== null && cleanedAddress !== '') {
          customerDoc.address = cleanedAddress;
        }
        if (cleanedGst !== undefined && cleanedGst !== null && cleanedGst !== '') {
          customerDoc.gstNumber = cleanedGst;
        }
        if (customerType) customerDoc.customerType = customerType;
        const currentTotal = new Decimal(customerDoc.totalPurchaseAmount?.toString() || '0');
        customerDoc.totalPurchaseAmount = mongoose.Types.Decimal128.fromString(currentTotal.plus(grandTotalDec).toFixed(2));
        customerDoc.totalInvoicesCount += 1;
        customerDoc.lastPurchaseDate = new Date();
        customerDoc.lastInvoiceNumber = invoiceNumber;
      } else {
        const createdCustomers = await Customer.create(
          [
            {
              name: customerName,
              mobile: customerMobile,
              email: customerEmail || null,
              address: cleanedAddress || null,
              gstNumber: cleanedGst || null,
              customerType: customerType || 'Individual',
              defaultDiscounts: [],
              totalPurchaseAmount: mongoose.Types.Decimal128.fromString(grandTotalDec.toFixed(2)),
              totalInvoicesCount: 1,
              lastPurchaseDate: new Date(),
              lastInvoiceNumber: invoiceNumber,
            },
          ],
          session ? { session } : {}
        );
        customerDoc = createdCustomers[0];
      }

      // Apply any explicit "saveAsDefault" packet discount updates requested by Admin
      const now = new Date();
      for (const item of itemsForCalculation) {
        if (item.saveAsDefault && customerDoc) {
          const existingIdx = customerDoc.defaultDiscounts.findIndex(
            (d) => d.productId.toString() === item.product._id.toString()
          );
          if (item.discountType === 'none') {
            if (existingIdx >= 0) {
              const removed = customerDoc.defaultDiscounts[existingIdx];
              customerDoc.defaultDiscounts.splice(existingIdx, 1);
              await CustomerDiscountHistory.create(
                [
                  {
                    customerId: customerDoc._id,
                    productId: item.product._id,
                    productName: item.product.name,
                    action: 'removed',
                    originalSellingPrice: mongoose.Types.Decimal128.fromString(item.normalPrice),
                    discountType: 'none',
                    discountValue: mongoose.Types.Decimal128.fromString('0.00'),
                    finalSellingPrice: mongoose.Types.Decimal128.fromString(item.normalPrice),
                    previousDiscount: {
                      discountType: removed.discountType,
                      discountValue: removed.discountValue.toString(),
                      finalSellingPrice: removed.finalSellingPrice.toString(),
                    },
                    reason: `Removed during billing (${invoiceNumber})`,
                    changedBy: req.session.userId,
                  },
                ],
                session ? { session } : {}
              );
            }
          } else {
            const prev =
              existingIdx >= 0
                ? {
                    discountType: customerDoc.defaultDiscounts[existingIdx].discountType,
                    discountValue: customerDoc.defaultDiscounts[existingIdx].discountValue.toString(),
                    finalSellingPrice: customerDoc.defaultDiscounts[existingIdx].finalSellingPrice.toString(),
                  }
                : null;
            const entry = {
              productId: item.product._id as mongoose.Types.ObjectId,
              productName: item.product.name,
              originalSellingPrice: mongoose.Types.Decimal128.fromString(item.normalPrice),
              discountType: item.discountType as SavedDiscountType,
              discountValue: mongoose.Types.Decimal128.fromString(item.discountValue),
              finalSellingPrice: mongoose.Types.Decimal128.fromString(item.unitPrice),
              createdAt: existingIdx >= 0 ? customerDoc.defaultDiscounts[existingIdx].createdAt : now,
              updatedAt: now,
            };
            if (existingIdx >= 0) {
              customerDoc.defaultDiscounts[existingIdx] = entry;
            } else {
              customerDoc.defaultDiscounts.push(entry);
            }
            await CustomerDiscountHistory.create(
              [
                {
                  customerId: customerDoc._id,
                  productId: item.product._id,
                  productName: item.product.name,
                  action: existingIdx >= 0 ? 'updated' : 'created',
                  originalSellingPrice: entry.originalSellingPrice,
                  discountType: entry.discountType,
                  discountValue: entry.discountValue,
                  finalSellingPrice: entry.finalSellingPrice,
                  previousDiscount: prev,
                  reason: `Saved during billing (${invoiceNumber})`,
                  changedBy: req.session.userId,
                },
              ],
              session ? { session } : {}
            );
          }
        }
      }

      if (existingCustomer && customerDoc) {
        await customerDoc.save(session ? { session } : undefined);
      }

      // Snapshot line items (preserving originalPrice, discount details, and final unitPrice immutably)
      const snapshotLines = itemsForCalculation.map((item, index) => {
        const calc = totals.lines[index];
        return {
          lineNumber: index + 1,
          productId: item.product._id,
          productName: item.product.name,
          productType: item.productType,
          unit: item.product.packType || 'packet',
          quantity: item.quantity,
          originalPrice: mongoose.Types.Decimal128.fromString(item.normalPrice),
          discountType: item.discountType,
          discountValue: mongoose.Types.Decimal128.fromString(item.discountValue),
          discountPerUnit: mongoose.Types.Decimal128.fromString(item.discountPerUnit),
          discountAmount: mongoose.Types.Decimal128.fromString(item.discountLineTotal),
          sellingPrice: mongoose.Types.Decimal128.fromString(item.unitPrice),
          purchaseCost: item.product.purchasePrice,
          gstRate: item.gstRate,
          taxableAmount: mongoose.Types.Decimal128.fromString(calc.taxableAmount),
          cgst: mongoose.Types.Decimal128.fromString(calc.cgst),
          sgst: mongoose.Types.Decimal128.fromString(calc.sgst),
          lineTotal: mongoose.Types.Decimal128.fromString(calc.lineTotal),
        };
      });

      // Create Invoice record
      const invoiceDocs = await Invoice.create(
        [
          {
            invoiceNumber,
            customerId: customerDoc?._id || null,
            customerName,
            customerMobile,
            customerAddress: cleanedAddress ?? customerDoc?.address ?? null,
            customerGstNumber: cleanedGst ?? customerDoc?.gstNumber ?? null,
            customerEmail: customerEmail || null,
            status: 'finalized',
            lines: snapshotLines,
            subtotalOriginal: mongoose.Types.Decimal128.fromString(subtotalOriginal.toFixed(2)),
            billDiscountType: billDiscRes.billDiscountType,
            billDiscountValue: mongoose.Types.Decimal128.fromString(billDiscRes.billDiscountValue),
            billDiscountAmount: mongoose.Types.Decimal128.fromString(billDiscRes.billDiscountAmount),
            totalDiscount: mongoose.Types.Decimal128.fromString(combinedTotalDiscount.toFixed(2)),
            subtotalTaxable: mongoose.Types.Decimal128.fromString(finalSubtotalTaxable.toFixed(2)),
            totalCgst: mongoose.Types.Decimal128.fromString(finalTotalCgst.toFixed(2)),
            totalSgst: mongoose.Types.Decimal128.fromString(finalTotalSgst.toFixed(2)),
            grandTotal: mongoose.Types.Decimal128.fromString(grandTotal.toFixed(2)),
            amountPaid: mongoose.Types.Decimal128.fromString(amountPaid.toFixed(2)),
            outstandingAmount: mongoose.Types.Decimal128.fromString(
              outstandingAmount.greaterThan(0) ? outstandingAmount.toFixed(2) : '0.00'
            ),
            idempotencyKey: idempotencyKey || null,
            billedBy: req.session.userId,
            invoicedAt: new Date(),
            finalizedAt: new Date(),
          },
        ],
        session ? { session } : {}
      );
      const invoice = invoiceDocs[0];

      // Create Payment record
      if (amountPaid.greaterThan(0)) {
        await Payment.create(
          [
            {
              invoiceId: invoice._id,
              invoiceNumber: invoice.invoiceNumber,
              method: payment.method,
              cashAmount: mongoose.Types.Decimal128.fromString(cash.toFixed(2)),
              upiAmount: mongoose.Types.Decimal128.fromString(upi.toFixed(2)),
              totalAmount: mongoose.Types.Decimal128.fromString(amountPaid.toFixed(2)),
              upiReference: payment.upiReference || null,
              recordedBy: req.session.userId,
              paidAt: new Date(),
              note: payment.note || null,
            },
          ],
          session ? { session } : {}
        );
      }

      // Deduct stock atomically and log StockMovements
      for (const item of itemsForCalculation) {
        // Atomic deduction with condition stock >= quantity to prevent simultaneous overselling
        const updated = await Product.findOneAndUpdate(
          {
            _id: item.product._id,
            stock: { $gte: item.quantity },
          },
          { $inc: { stock: -item.quantity } },
          { new: true, session: session || undefined }
        );

        if (!updated) {
          throw createError(
            `Simultaneous sale prevented: stock for "${item.product.name}" was modified by another operator.`,
            409,
            'STOCK_CONFLICT'
          );
        }

        const stockAfter = updated.stock;
        const stockBefore = stockAfter + item.quantity;

        await StockMovement.create(
          [
            {
              productId: item.product._id,
              productName: item.product.name,
              movementType: 'sale',
              delta: -item.quantity,
              stockBefore,
              stockAfter,
              referenceType: 'invoice',
              referenceId: invoice._id,
              reason: `Billed in ${invoice.invoiceNumber}`,
              performedBy: req.session.userId,
            },
          ],
          session ? { session } : {}
        );
      }

      // Audit Log
      await AuditLog.create(
        [
          {
            actorId: req.session.userId,
            actorEmail: req.session.email,
            actorRole: req.session.role,
            action: 'invoice.finalized',
            entity: 'invoice',
            entityId: invoice._id,
            after: {
              invoiceNumber: invoice.invoiceNumber,
              grandTotal: totals.grandTotal,
              amountPaid: amountPaid.toFixed(2),
              outstandingAmount: outstandingAmount.toFixed(2),
              customerName,
              customerMobile,
            },
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
          },
        ],
        session ? { session } : {}
      );

      if (session) {
        await session.commitTransaction();
      }

      logger.info(`Invoice finalized: ${invoice.invoiceNumber} | Grand Total: ₹${totals.grandTotal} | By: ${req.session.email}`);

      // Generate instant WhatsApp share URLs and dispatch async background notifications
      const { adminShareUrl, customerShareUrl } = getWhatsAppShareUrls(invoice);
      dispatchInvoiceNotifications(invoice).catch((notifErr) =>
        logger.warn('Background invoice notification dispatch error', { error: notifErr })
      );

      res.status(201).json({
        success: true,
        data: {
          invoice: invoice.toJSON(),
          whatsappAdminUrl: adminShareUrl,
          whatsappCustomerUrl: customerShareUrl,
        },
      });
    } catch (txError) {
      if (session) {
        await session.abortTransaction();
      }
      throw txError;
    } finally {
      if (session) {
        await session.endSession();
      }
    }
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/invoices
 * Search & List past invoices
 */
export async function listInvoices(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {};

    if (req.query.search) {
      const s = req.query.search as string;
      filter.$or = [
        { invoiceNumber: new RegExp(s, 'i') },
        { customerName: new RegExp(s, 'i') },
        { customerMobile: new RegExp(s, 'i') },
      ];
    }

    if (req.query.status) {
      filter.status = req.query.status;
    }

    if (req.query.hasOutstanding === 'true') {
      filter.$expr = { $gt: [{ $toDouble: '$outstandingAmount' }, 0] };
    }

    if (req.query.from || req.query.to) {
      const dateFilter: Record<string, unknown> = {};
      if (req.query.from) dateFilter.$gte = new Date(req.query.from as string);
      if (req.query.to) dateFilter.$lte = new Date(req.query.to as string);
      filter.invoicedAt = dateFilter;
    }

    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .sort({ invoicedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('billedBy', 'name email'),
      Invoice.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        invoices: invoices.map((i) => i.toJSON()),
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/invoices/:id
 */
export async function getInvoiceById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const invoice = await Invoice.findById(req.params.id).populate('billedBy', 'name email');
    if (!invoice) {
      return next(createError('Invoice not found', 404, 'NOT_FOUND'));
    }

    const payments = await Payment.find({ invoiceId: invoice._id }).sort({ paidAt: 1 }).populate('recordedBy', 'name email');

    res.status(200).json({
      success: true,
      data: {
        invoice: invoice.toJSON(),
        payments: payments.map((p) => p.toJSON()),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/invoices/:id/pdf
 * Streams an A4 branded invoice PDF.
 * Never modifies or re-evaluates historical invoice prices.
 */
export async function downloadInvoicePdf(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
      return next(createError('Invoice not found', 404, 'NOT_FOUND'));
    }

    const safeFilename = `Invoice-${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);

    const fontQuery = (req.query.font as string)?.toLowerCase();
    const fontStyle: PdfFontStyle =
      fontQuery === 'helvetica' || fontQuery === 'courier' || fontQuery === 'times'
        ? fontQuery
        : 'times';

    const doc = generateInvoicePdf(invoice, DEFAULT_BUSINESS_DETAILS, fontStyle);
    doc.pipe(res);
    doc.end();
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/invoices/:id/payments
 * Record an additional payment against an invoice with outstanding balance.
 * Strictly preserves original line item snapshots.
 */
export async function recordAdditionalPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const { method, cashAmount, upiAmount, upiReference, note } = req.body;

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return next(createError('Invoice not found', 404, 'NOT_FOUND'));
    }

    const cash = new Decimal(cashAmount || '0.00');
    const upi = new Decimal(upiAmount || '0.00');
    let paymentTotal: Decimal;

    if (method === 'cash') paymentTotal = cash;
    else if (method === 'upi') paymentTotal = upi;
    else paymentTotal = cash.plus(upi);

    const currentOutstanding = new Decimal(invoice.outstandingAmount.toString());

    if (paymentTotal.greaterThan(currentOutstanding)) {
      return next(
        createError(
          `Payment amount (₹${paymentTotal.toFixed(2)}) exceeds outstanding balance (₹${currentOutstanding.toFixed(2)})`,
          422,
          'PAYMENT_EXCEEDS_OUTSTANDING'
        )
      );
    }

    const newAmountPaid = new Decimal(invoice.amountPaid.toString()).plus(paymentTotal);
    const newOutstanding = currentOutstanding.minus(paymentTotal);

    // Save payment record
    const payment = await Payment.create({
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      method,
      cashAmount: mongoose.Types.Decimal128.fromString(cash.toFixed(2)),
      upiAmount: mongoose.Types.Decimal128.fromString(upi.toFixed(2)),
      totalAmount: mongoose.Types.Decimal128.fromString(paymentTotal.toFixed(2)),
      upiReference: upiReference || null,
      recordedBy: req.session.userId,
      paidAt: new Date(),
      note: note || 'Additional payment against outstanding balance',
    });

    // Update denormalized payment totals on invoice (lines snapshot untouched!)
    invoice.amountPaid = mongoose.Types.Decimal128.fromString(newAmountPaid.toFixed(2));
    invoice.outstandingAmount = mongoose.Types.Decimal128.fromString(newOutstanding.toFixed(2));
    await invoice.save();

    await AuditLog.create({
      actorId: req.session.userId,
      actorEmail: req.session.email,
      actorRole: req.session.role,
      action: 'invoice.additional_payment',
      entity: 'payment',
      entityId: payment._id,
      after: {
        invoiceNumber: invoice.invoiceNumber,
        paymentAmount: paymentTotal.toFixed(2),
        remainingOutstanding: newOutstanding.toFixed(2),
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(201).json({
      success: true,
      data: {
        payment: payment.toJSON(),
        amountPaid: newAmountPaid.toFixed(2),
        outstandingAmount: newOutstanding.toFixed(2),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/invoices/:id
 * Admin only: Atomically deletes a past bill, restores product stock quantities,
 * records proper StockMovements, deletes associated payments, rolls back customer
 * billing totals / last invoice metadata, and records an AuditLog entry.
 */
export async function deleteInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const reasonInput =
    (typeof req.body?.reason === 'string' && req.body.reason.trim()) ||
    (typeof req.query?.reason === 'string' && req.query.reason.trim()) ||
    'Bill deleted by admin (items changed / cancelled)';

  if (!rawId || !mongoose.Types.ObjectId.isValid(rawId)) {
    return next(createError('Invalid invoice ID', 400, 'INVALID_ID'));
  }

  const replicaSet = isReplicaSetCapable();
  const session = replicaSet ? await mongoose.startSession() : null;

  try {
    if (session) {
      session.startTransaction();
    }

    const invoice = await Invoice.findById(rawId).session(session || null);
    if (!invoice) {
      if (session?.inTransaction()) await session.abortTransaction();
      return next(createError('Invoice not found', 404, 'INVOICE_NOT_FOUND'));
    }

    const restoredItems: Array<{ productId: string; productName: string; quantityRestored: number; stockAfter: number }> = [];

    // 1. Restore product stock for each line item and write valid StockMovement records
    for (const line of invoice.lines || []) {
      if (line.productId && line.quantity > 0) {
        const updatedProduct = await Product.findByIdAndUpdate(
          line.productId,
          { $inc: { stock: line.quantity } },
          { new: true, session: session || undefined }
        );

        if (updatedProduct) {
          const stockAfter = updatedProduct.stock;
          const stockBefore = Math.max(0, stockAfter - line.quantity);

          await StockMovement.create(
            [
              {
                productId: updatedProduct._id,
                productName: line.productName || updatedProduct.name,
                movementType: 'adjustment',
                delta: line.quantity,
                stockBefore,
                stockAfter,
                referenceType: 'invoice_deletion',
                referenceId: invoice._id,
                reason: `Stock restored: deleted invoice ${invoice.invoiceNumber} (${reasonInput})`,
                performedBy: req.session.userId,
              },
            ],
            session ? { session } : {}
          );

          restoredItems.push({
            productId: updatedProduct._id.toString(),
            productName: line.productName || updatedProduct.name,
            quantityRestored: line.quantity,
            stockAfter,
          });
        }
      }
    }

    // 2. Remove associated payment records
    const deletedPayments = await Payment.deleteMany(
      { invoiceId: invoice._id },
      session ? { session } : {}
    );

    // 3. Remove invoice document
    await Invoice.findByIdAndDelete(invoice._id, session ? { session } : {});

    // 4. Roll back customer billing totals & last invoice metadata in 'customers' collection
    const customerQuery = invoice.customerId
      ? { _id: invoice.customerId }
      : { mobile: invoice.customerMobile };
    const customerDoc = await Customer.findOne(customerQuery).session(session || null);
    let customerUpdated = false;

    if (customerDoc) {
      const invTotal = new Decimal(invoice.grandTotal?.toString() || '0.00');
      const currentTotal = new Decimal(customerDoc.totalPurchaseAmount?.toString() || '0.00');
      const nextTotal = currentTotal.minus(invTotal);
      customerDoc.totalPurchaseAmount = mongoose.Types.Decimal128.fromString(
        nextTotal.greaterThan(0) ? nextTotal.toFixed(2) : '0.00'
      );
      customerDoc.totalInvoicesCount = Math.max(0, (customerDoc.totalInvoicesCount || 0) - 1);

      // Recompute latest remaining invoice for this customer
      const latestRemaining = await Invoice.findOne({
        $or: [{ customerId: customerDoc._id }, { customerMobile: customerDoc.mobile }],
      })
        .sort({ invoicedAt: -1 })
        .session(session || null);

      if (latestRemaining) {
        customerDoc.lastInvoiceNumber = latestRemaining.invoiceNumber;
        customerDoc.lastPurchaseDate = latestRemaining.invoicedAt;
      } else {
        customerDoc.lastInvoiceNumber = '';
      }

      await customerDoc.save(session ? { session } : undefined);
      customerUpdated = true;
    }

    // 5. Record immutable AuditLog entry
    await AuditLog.create(
      [
        {
          actorId: req.session.userId,
          actorEmail: req.session.email,
          actorRole: req.session.role,
          action: 'invoice.deleted',
          entity: 'invoice',
          entityId: invoice._id,
          before: {
            invoiceNumber: invoice.invoiceNumber,
            grandTotal: invoice.grandTotal.toString(),
            customerName: invoice.customerName,
            customerMobile: invoice.customerMobile,
            linesCount: invoice.lines?.length || 0,
            restoredItems,
            paymentsDeleted: deletedPayments.deletedCount || 0,
            customerUpdated,
          },
          after: {
            reason: reasonInput,
          },
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      ],
      session ? { session } : {}
    );

    if (session) {
      await session.commitTransaction();
    }

    logger.info(
      `Invoice ${invoice.invoiceNumber} deleted by ${req.session.email} | Restored ${restoredItems.length} product line(s) | Payments removed: ${deletedPayments.deletedCount || 0} | Customer updated: ${customerUpdated}`
    );

    res.status(200).json({
      success: true,
      data: {
        message: `Invoice ${invoice.invoiceNumber} deleted. Product stock restored and customer billing totals updated.`,
        invoiceNumber: invoice.invoiceNumber,
        restoredItems,
        paymentsDeleted: deletedPayments.deletedCount || 0,
        customerUpdated,
      },
    });
  } catch (error) {
    if (session?.inTransaction()) {
      await session.abortTransaction();
    }
    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}
