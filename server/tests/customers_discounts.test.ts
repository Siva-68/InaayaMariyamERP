import Decimal from 'decimal.js';
import request from 'supertest';
import app from '../src/index';
import {
  calculateLineDiscount,
  calculateBillDiscount,
  isPacketProduct,
  resolveProductType,
  escapeRegex,
  INDIAN_MOBILE_REGEX,
  GSTIN_REGEX,
} from '../src/utils/discount';
import { calculateInvoiceTotals } from '../src/utils/money';

describe('Customer Management & Packet-Only Discount Engine', () => {
  describe('Product Type Eligibility (Never relies on product name)', () => {
    it('treats explicit productType="packet" as eligible for discounts', () => {
      expect(isPacketProduct({ productType: 'packet', packType: 'jar' })).toBe(true);
    });

    it('treats explicit productType="jar" as NOT eligible even if packType or name implies packet', () => {
      expect(isPacketProduct({ productType: 'jar', packType: 'packet' })).toBe(false);
    });

    it('falls back cleanly to category (JAR/Jar/PACKET/PACKER) and packType for legacy products', () => {
      expect(resolveProductType({ packType: 'packet' })).toBe('packet');
      expect(resolveProductType({ packType: 'jar' })).toBe('jar');
      expect(resolveProductType({ category: 'JAR', packType: 'packet' })).toBe('jar');
      expect(resolveProductType({ category: 'Jar', packType: 'packet' })).toBe('jar');
      expect(resolveProductType({ category: 'PACKET', packType: 'packet' })).toBe('packet');
      expect(resolveProductType({ category: 'PACKER', packType: 'packet' })).toBe('packet');
      expect(isPacketProduct({ category: 'JAR', packType: 'packet' })).toBe(false);
      expect(isPacketProduct({ category: 'Jar', packType: 'packet' })).toBe(false);
      expect(isPacketProduct({ category: 'PACKET', packType: 'packet' })).toBe(true);
      expect(isPacketProduct({ category: 'PACKER', packType: 'packet' })).toBe(true);
    });
  });

  describe('Option A, B, C Discount Calculations (decimal.js)', () => {
    it('Option A (fixed_price): ₹37.50 -> ₹35.00 × 20 = ₹700.00 (₹50.00 discount)', () => {
      const res = calculateLineDiscount({
        normalPrice: '37.50',
        quantity: 20,
        productType: 'packet',
        discountType: 'fixed_price',
        discountValue: '35.00',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.normalUnitPrice).toBe('37.50');
        expect(res.result.finalUnitPrice).toBe('35.00');
        expect(res.result.originalLineTotal).toBe('750.00');
        expect(res.result.discountLineTotal).toBe('50.00');
        expect(res.result.finalLineTotal).toBe('700.00');
      }
    });

    it('Option B (percentage): ₹37.50 - 5% = ₹35.625 × 20 = ₹712.50', () => {
      const res = calculateLineDiscount({
        normalPrice: '37.50',
        quantity: 20,
        productType: 'packet',
        discountType: 'percentage',
        discountValue: '5',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.finalUnitPrice).toBe('35.625');
        expect(res.result.originalLineTotal).toBe('750.00');
        expect(res.result.discountLineTotal).toBe('37.50');
        expect(res.result.finalLineTotal).toBe('712.50');
      }
    });

    it('Option C (fixed_amount): ₹37.50 - ₹2.50 = ₹35.00 × 20 = ₹700.00', () => {
      const res = calculateLineDiscount({
        normalPrice: '37.50',
        quantity: 20,
        productType: 'packet',
        discountType: 'fixed_amount',
        discountValue: '2.50',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.finalUnitPrice).toBe('35.00');
        expect(res.result.discountPerUnit).toBe('2.50');
        expect(res.result.discountLineTotal).toBe('50.00');
        expect(res.result.finalLineTotal).toBe('700.00');
      }
    });

    it('integrates discounted line total cleanly with GST-inclusive tax splitting', () => {
      const totals = calculateInvoiceTotals([
        { unitPrice: '35.625', quantity: 20, gstRate: 5, lineTotalOverride: '712.50' },
        { unitPrice: '105.00', quantity: 1, gstRate: 5, lineTotalOverride: '105.00' },
      ]);

      expect(totals.grandTotal).toBe('817.50');
      const reconstituted = new Decimal(totals.subtotalTaxable)
        .plus(totals.totalCgst)
        .plus(totals.totalSgst);
      expect(reconstituted.toFixed(2)).toBe('817.50');
    });
  });

  describe('Total Bill-Level Discount Calculations (Option A, B, C)', () => {
    it('Option A (fixed_price): ₹750.00 -> ₹700.00 (₹50.00 bill discount)', () => {
      const res = calculateBillDiscount('750.00', 'fixed_price', '700.00');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.billDiscountAmount).toBe('50.00');
        expect(res.result.finalGrandTotal).toBe('700.00');
      }
    });

    it('Option B (percentage): ₹750.00 - 10% = ₹675.00 (₹75.00 bill discount)', () => {
      const res = calculateBillDiscount('750.00', 'percentage', '10');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.billDiscountAmount).toBe('75.00');
        expect(res.result.finalGrandTotal).toBe('675.00');
      }
    });

    it('Option C (fixed_amount): ₹750.00 - ₹45.50 = ₹704.50', () => {
      const res = calculateBillDiscount('750.00', 'fixed_amount', '45.50');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.result.billDiscountAmount).toBe('45.50');
        expect(res.result.finalGrandTotal).toBe('704.50');
      }
    });

    it('rejects negative, >=100%, or exceeding bill discounts', () => {
      expect(calculateBillDiscount('500.00', 'percentage', '-5').ok).toBe(false);
      expect(calculateBillDiscount('500.00', 'percentage', '100').ok).toBe(false);
      expect(calculateBillDiscount('500.00', 'fixed_price', '550.00').ok).toBe(false);
      expect(calculateBillDiscount('500.00', 'fixed_amount', '500.00').ok).toBe(false);
    });
  });

  describe('Security & Validation Rules', () => {
    it('rejects any discount attempt on jar products', () => {
      for (const discountType of ['fixed_price', 'percentage', 'fixed_amount'] as const) {
        const res = calculateLineDiscount({
          normalPrice: '100.00',
          quantity: 1,
          productType: 'jar',
          discountType,
          discountValue: discountType === 'fixed_price' ? '90.00' : '10',
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error.code).toBe('DISCOUNT_NOT_ALLOWED_FOR_JAR');
        }
      }
    });

    it('rejects negative discounts, >= 100% discounts, and prices above normal price', () => {
      expect(
        calculateLineDiscount({
          normalPrice: '37.50',
          quantity: 1,
          productType: 'packet',
          discountType: 'percentage',
          discountValue: '-5',
        }).ok
      ).toBe(false);

      expect(
        calculateLineDiscount({
          normalPrice: '37.50',
          quantity: 1,
          productType: 'packet',
          discountType: 'percentage',
          discountValue: '100',
        }).ok
      ).toBe(false);

      expect(
        calculateLineDiscount({
          normalPrice: '37.50',
          quantity: 1,
          productType: 'packet',
          discountType: 'fixed_price',
          discountValue: '40.00',
        }).ok
      ).toBe(false);

      expect(
        calculateLineDiscount({
          normalPrice: '37.50',
          quantity: 1,
          productType: 'packet',
          discountType: 'fixed_amount',
          discountValue: '37.50',
        }).ok
      ).toBe(false);
    });

    it('validates Indian mobile numbers and GSTIN formats strictly', () => {
      expect(INDIAN_MOBILE_REGEX.test('9876543210')).toBe(true);
      expect(INDIAN_MOBILE_REGEX.test('5876543210')).toBe(false);
      expect(INDIAN_MOBILE_REGEX.test('98765')).toBe(false);

      expect(GSTIN_REGEX.test('33BEWPA6233E1ZO')).toBe(true);
      expect(GSTIN_REGEX.test('INVALID123')).toBe(false);
    });

    it('escapes regex special characters safely for customer search', () => {
      expect(escapeRegex('ABC (Stores) + Co.')).toBe('ABC \\(Stores\\) \\+ Co\\.');
    });
  });

  describe('Customer & Discount API Authorization', () => {
    it('protects all /api/customers routes with authentication (401 without session)', async () => {
      const id = '64b1f2e9a1b2c3d4e5f6a7b8';
      expect((await request(app).get('/api/customers/search?q=9876')).status).toBe(401);
      expect((await request(app).get('/api/customers')).status).toBe(401);
      expect((await request(app).post('/api/customers').send({ name: 'Test', mobile: '9876543210' })).status).toBe(401);
      expect((await request(app).patch(`/api/customers/${id}`).send({ name: 'Updated' })).status).toBe(401);
      expect(
        (
          await request(app)
            .put(`/api/customers/${id}/discounts`)
            .send({ productId: id, discountType: 'fixed_price', discountValue: '35.00' })
        ).status
      ).toBe(401);
      expect((await request(app).delete(`/api/customers/${id}/discounts/${id}`)).status).toBe(401);
      expect((await request(app).get(`/api/customers/${id}/discount-history`)).status).toBe(401);
      expect((await request(app).get(`/api/customers/${id}/invoices`)).status).toBe(401);
    });
  });
});
