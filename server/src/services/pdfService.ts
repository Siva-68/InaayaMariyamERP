import PDFDocument from 'pdfkit';
import type { IInvoice } from '../models/Invoice';
import { formatIstDateTime } from '../utils/dateUtils';
import { computeGstBreakdown } from '../utils/money';
import { numberToIndianWords } from '../utils/numberToWords';

export interface BusinessDetails {
  name: string;
  address: string;
  mobile: string;
  gstin: string;
}

export const DEFAULT_BUSINESS_DETAILS: BusinessDetails = {
  name: 'INAAYA ENTERPRISES',
  address: '38/185, Pattali Street East , Adivaram , Sivagiripatti , Dindigul , Tamil Nadu - 624601',
  mobile: '9597038755 , 7010760392',
  gstin: '33BEWPA6233E1ZO',
};

export type PdfFontStyle = 'times' | 'helvetica' | 'courier';

export interface FontSet {
  regular: string;
  bold: string;
  italic: string;
  displayName: string;
}

export const PDF_FONTS: Record<PdfFontStyle, FontSet> = {
  times: {
    regular: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    displayName: 'Times New Roman (Formal Tax Invoice Serif)',
  },
  helvetica: {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    displayName: 'Modern Sans-Serif (Helvetica / Arial)',
  },
  courier: {
    regular: 'Courier',
    bold: 'Courier-Bold',
    italic: 'Courier-Oblique',
    displayName: 'Courier Monospace (Thermal POS Format)',
  },
};

/**
 * Generates an A4 professional Indian GST retail tax invoice PDF matching
 * the user's specification and tax invoice layout:
 * - Shop Name & Complete Address
 * - Mobile No (left) | GSTIN (right)
 * - Customer Name (left) | Customer MobileNum (right)
 * - Invoice No & Date
 * - Itemized table: S.No | Description | Qty | Price | GST % | Amount
 * - GST Slab Breakdown Table (GST % | Taxable Value | CGST | SGST | Total Tax)
 * - Summary box with explicit GST rate percentage applied before the Total sum
 * - Amount in Words (Rupees ... Only)
 * - Authorized signatory and appreciation footer
 * - Multi-font support: Times New Roman (default), Modern Sans (Helvetica), and Courier POS
 */
export function generateInvoicePdf(
  invoice: IInvoice,
  business: BusinessDetails = DEFAULT_BUSINESS_DETAILS,
  fontStyle: PdfFontStyle = 'times'
): InstanceType<typeof PDFDocument> {
  const fonts = PDF_FONTS[fontStyle] || PDF_FONTS.times;

  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    info: {
      Title: `Invoice ${invoice.invoiceNumber}`,
      Author: business.name,
      Subject: 'Retail Tax Invoice',
    },
  });

  const primaryColor = '#8B1E1E';
  const darkColor = '#5C1414';
  const lightBg = '#FDF4F4';
  const grayDark = '#1A1A1A';
  const grayLight = '#4B5563';
  const grayBorder = '#D6D3D1';

  const pageWidth = 595.28;
  const margin = 36;
  const contentWidth = pageWidth - margin * 2;

  // ── Header Top Accent (Red-Brown Palette) ───────────────────
  doc.rect(margin, margin, contentWidth, 4).fill(primaryColor);

  let y = margin + 12;

  // Title: TAX INVOICE
  doc
    .font(fonts.bold)
    .fontSize(10)
    .fillColor(primaryColor)
    .text('RETAIL TAX INVOICE', margin, y, { align: 'center', width: contentWidth });

  y += 14;

  // Shop Name (Centered)
  doc
    .font(fonts.bold)
    .fontSize(22)
    .fillColor(primaryColor)
    .text(business.name, margin, y, { align: 'center', width: contentWidth });

  y += 26;

  // Address in the next line (Aligned Center)
  doc
    .font(fonts.regular)
    .fontSize(9)
    .fillColor(grayDark)
    .text(business.address, margin, y, { align: 'center', width: contentWidth });

  y += 20;

  // Divider
  doc.strokeColor(grayBorder).lineWidth(0.75).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
  y += 8;

  // ── Contact Number of Owner & GSTIN No ──
  doc
    .font(fonts.bold)
    .fontSize(9)
    .fillColor(grayDark)
    .text(`Contact No :  ${business.mobile}`, margin + 4, y);

  doc.text(`GSTIN :  ${business.gstin}`, margin, y, {
    align: 'right',
    width: contentWidth - 4,
  });

  y += 15;

  // ── Customer Name (Left) & Customer Number (Right) ──
  doc
    .font(fonts.bold)
    .fontSize(9.5)
    .fillColor(primaryColor)
    .text(`Customer Name :  ${invoice.customerName}`, margin + 4, y);

  doc
    .font(fonts.bold)
    .fontSize(9.5)
    .fillColor(primaryColor)
    .text(`Customer Number :  +91 ${invoice.customerMobile}`, margin, y, {
      align: 'right',
      width: contentWidth - 4,
    });

  y += 15;

  // Optional Customer Address & GSTIN (backward compatible)
  if (invoice.customerAddress || invoice.customerGstNumber) {
    doc.font(fonts.regular).fontSize(8.5).fillColor(grayDark);
    if (invoice.customerAddress) {
      doc.text(`Address :  ${invoice.customerAddress}`, margin + 4, y, {
        width: invoice.customerGstNumber ? contentWidth * 0.62 : contentWidth - 8,
        ellipsis: true,
      });
    }
    if (invoice.customerGstNumber) {
      doc.text(`Customer GSTIN :  ${invoice.customerGstNumber}`, margin, y, {
        align: 'right',
        width: contentWidth - 4,
      });
    }
    y += 13;
  }

  // Invoice Number & Date
  doc
    .font(fonts.regular)
    .fontSize(8.5)
    .fillColor(grayLight)
    .text(`Invoice No :  ${invoice.invoiceNumber}`, margin + 4, y);

  doc.text(`Date :  ${formatIstDateTime(new Date(invoice.invoicedAt))}`, margin, y, {
    align: 'right',
    width: contentWidth - 4,
  });

  y += 16;

  // Divider above table
  doc.strokeColor(primaryColor).lineWidth(1.2).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
  y += 6;

  // ── Items Table: S.No | Description | Price | CGST (2.5%) | SGST (2.5%) | Total Price ──
  const colSno = margin + 4;
  const colDesc = margin + 38;
  const colPrice = margin + 240;
  const colCgst = margin + 315;
  const colSgst = margin + 385;
  const colTotal = margin + 455;

  // Table Header Background
  doc.rect(margin, y, contentWidth, 22).fill(lightBg);

  const thY = y + 6;
  doc.font(fonts.bold).fontSize(8.5).fillColor(darkColor);
  doc.text('S.No', colSno, thY, { width: 30, align: 'center' });
  doc.text('Description', colDesc, thY);
  doc.text('Price (₹)', colPrice, thY, { width: 70, align: 'right' });
  doc.text('CGST (2.5%)', colCgst, thY, { width: 65, align: 'right' });
  doc.text('SGST (2.5%)', colSgst, thY, { width: 65, align: 'right' });
  doc.text('Total Price', colTotal, thY, { width: 65, align: 'right' });

  y += 24;

  // Table Rows
  const hasAnyDiscount = Number(invoice.totalDiscount?.toString() || 0) > 0;
  (invoice.lines || []).forEach((line, index) => {
    const lineDisc = Number(line.discountAmount?.toString() || 0);
    const rowHeight = lineDisc > 0 ? 28 : 20;
    const isEven = index % 2 === 0;
    if (isEven) {
      doc.rect(margin, y, contentWidth, rowHeight).fill('#FAFAFA');
    }

    const desc = `${line.productName}${line.quantity > 1 ? ` (Qty: ${line.quantity})` : ''}`;
    const taxablePrice = Number(line.taxableAmount?.toString() || line.sellingPrice?.toString() || 0).toFixed(2);
    const cgstVal = Number(line.cgst?.toString() || 0).toFixed(2);
    const sgstVal = Number(line.sgst?.toString() || 0).toFixed(2);
    const totalVal = Number(line.lineTotal?.toString() || 0).toFixed(2);

    doc.font(fonts.regular).fontSize(8.5).fillColor(grayDark);
    doc.text(String(index + 1), colSno, y + 5, { width: 30, align: 'center' });
    doc.text(desc, colDesc, y + 5, { width: 195, ellipsis: true });
    if (lineDisc > 0) {
      const orig = Number(line.originalPrice?.toString() || line.sellingPrice?.toString() || 0).toFixed(2);
      const discUnit = line.sellingPrice?.toString() || '0.00';
      doc
        .font(fonts.italic)
        .fontSize(7)
        .fillColor('#059669')
        .text(`MRP/Rate: ₹${orig} → ₹${discUnit} (Disc: -₹${lineDisc.toFixed(2)})`, colDesc, y + 16, {
          width: 195,
          ellipsis: true,
        });
      doc.font(fonts.regular).fontSize(8.5).fillColor(grayDark);
    }
    doc.text(`₹${taxablePrice}`, colPrice, y + 5, { width: 70, align: 'right' });
    doc.text(`₹${cgstVal}`, colCgst, y + 5, { width: 65, align: 'right' });
    doc.text(`₹${sgstVal}`, colSgst, y + 5, { width: 65, align: 'right' });
    doc.font(fonts.bold).text(`₹${totalVal}`, colTotal, y + 5, { width: 65, align: 'right' });

    y += rowHeight;
  });

  // Table bottom border
  doc.strokeColor(grayBorder).lineWidth(0.75).moveTo(margin, y + 2).lineTo(margin + contentWidth, y + 2).stroke();
  y += 12;

  // ── Compute GST Slab Breakdown ─────────────────────────────
  const slabs = computeGstBreakdown(invoice.lines || []);

  // ── Bottom Section: Left = GST Slab Table | Right = Summary ──
  const startBottomY = y;
  const leftBoxWidth = 265;
  const rightBoxWidth = contentWidth - leftBoxWidth - 10;
  const rightBoxX = margin + leftBoxWidth + 10;

  // Left: GST Slab Table (Exact layout from user's uploaded tax invoice image)
  doc.font(fonts.bold).fontSize(8.5).fillColor(darkColor).text('GST Rate Breakdown Slabs', margin, y);
  y += 14;

  doc.rect(margin, y, leftBoxWidth, 18).fill(lightBg);
  const slabThY = y + 4;
  doc.font(fonts.bold).fontSize(7.5).fillColor(darkColor);
  doc.text('GST %', margin + 4, slabThY, { width: 42 });
  doc.text('Taxable Val', margin + 48, slabThY, { width: 55, align: 'right' });
  doc.text('CGST', margin + 108, slabThY, { width: 45, align: 'right' });
  doc.text('SGST', margin + 158, slabThY, { width: 45, align: 'right' });
  doc.text('Total Tax', margin + 208, slabThY, { width: 50, align: 'right' });
  y += 18;

  slabs.forEach((s) => {
    doc.rect(margin, y, leftBoxWidth, 16).fillAndStroke('#FFFFFF', '#E5E7EB');
    doc.font(fonts.regular).fontSize(7.5).fillColor(grayDark);
    doc.text(`${s.rate}%`, margin + 4, y + 4, { width: 42 });
    doc.text(`₹${s.taxableValue}`, margin + 48, y + 4, { width: 55, align: 'right' });
    doc.text(`₹${s.cgst}`, margin + 108, y + 4, { width: 45, align: 'right' });
    doc.text(`₹${s.sgst}`, margin + 158, y + 4, { width: 45, align: 'right' });
    doc.text(`₹${s.totalTax}`, margin + 208, y + 4, { width: 50, align: 'right' });
    y += 16;
  });

  // Amount in Words Box under Left Slab Table
  y += 10;
  const totalAmountNum = Number(invoice.grandTotal?.toString() || 0);
  const words = numberToIndianWords(totalAmountNum);
  doc.font(fonts.bold).fontSize(8).fillColor(grayLight).text('Amount in Words:', margin, y);
  y += 12;
  doc
    .font(fonts.bold)
    .fontSize(8.5)
    .fillColor(primaryColor)
    .text(words, margin, y, { width: leftBoxWidth });

  // Right: Summary Box with explicit GST percentages applied before total sum
  const billDiscValNum = Number(invoice.billDiscountAmount?.toString() || 0);
  const summaryBoxHeight = Math.max(115, 80 + slabs.length * 28 + (hasAnyDiscount ? 30 : 0) + (billDiscValNum > 0 ? 15 : 0));
  doc.rect(rightBoxX, startBottomY, rightBoxWidth, summaryBoxHeight).fillAndStroke('#F9FAFB', grayBorder);

  let curSY = startBottomY + 8;
  if (hasAnyDiscount) {
    const origSub = Number(invoice.subtotalOriginal?.toString() || 0).toFixed(2);
    const totDisc = Number(invoice.totalDiscount?.toString() || 0).toFixed(2);
    doc.font(fonts.regular).fontSize(8).fillColor(grayLight);
    doc.text('Normal Total :', rightBoxX + 10, curSY);
    doc.font(fonts.bold).fillColor(grayDark).text(`₹${origSub}`, rightBoxX + 110, curSY, {
      align: 'right',
      width: rightBoxWidth - 120,
    });
    curSY += 14;
    if (billDiscValNum > 0) {
      doc.font(fonts.regular).fontSize(8).fillColor('#059669');
      doc.text('Bill Discount :', rightBoxX + 10, curSY);
      doc.font(fonts.bold).text(`-₹${billDiscValNum.toFixed(2)}`, rightBoxX + 110, curSY, {
        align: 'right',
        width: rightBoxWidth - 120,
      });
      curSY += 14;
    }
    doc.font(fonts.regular).fontSize(8).fillColor('#059669');
    doc.text('Total Discount :', rightBoxX + 10, curSY);
    doc.font(fonts.bold).text(`-₹${totDisc}`, rightBoxX + 110, curSY, {
      align: 'right',
      width: rightBoxWidth - 120,
    });
    curSY += 15;
  }
  doc.font(fonts.regular).fontSize(8.5).fillColor(grayLight);
  doc.text('Taxable Subtotal :', rightBoxX + 10, curSY);
  doc.font(fonts.bold).fillColor(grayDark).text(`₹${invoice.subtotalTaxable}`, rightBoxX + 110, curSY, {
    align: 'right',
    width: rightBoxWidth - 120,
  });
  curSY += 16;

  // Mention each GST Rate applied with percentage e.g. 18% (CGST 9% + SGST 9%)
  slabs.forEach((s) => {
    doc.font(fonts.regular).fontSize(8).fillColor(grayLight);
    doc.text(`CGST (${s.cgstRate}%) :`, rightBoxX + 10, curSY);
    doc.font(fonts.bold).fillColor(grayDark).text(`₹${s.cgst}`, rightBoxX + 110, curSY, {
      align: 'right',
      width: rightBoxWidth - 120,
    });
    curSY += 14;

    doc.font(fonts.regular).fontSize(8).fillColor(grayLight);
    doc.text(`SGST (${s.sgstRate}%) :`, rightBoxX + 10, curSY);
    doc.font(fonts.bold).fillColor(grayDark).text(`₹${s.sgst}`, rightBoxX + 110, curSY, {
      align: 'right',
      width: rightBoxWidth - 120,
    });
    curSY += 14;

    doc.font(fonts.bold).fontSize(8).fillColor(darkColor);
    doc.text(`Total GST (${s.rate}%) :`, rightBoxX + 10, curSY);
    doc.text(`₹${s.totalTax}`, rightBoxX + 110, curSY, {
      align: 'right',
      width: rightBoxWidth - 120,
    });
    curSY += 16;
  });

  // Total divider
  doc.strokeColor(grayBorder).lineWidth(0.75).moveTo(rightBoxX + 10, curSY).lineTo(rightBoxX + rightBoxWidth - 10, curSY).stroke();
  curSY += 8;

  // Grand Total
  doc.font(fonts.bold).fontSize(11).fillColor(darkColor).text('Net Total :', rightBoxX + 10, curSY);
  doc.fontSize(12).fillColor(primaryColor).text(`₹${Number(invoice.grandTotal?.toString() || 0).toFixed(2)}`, rightBoxX + 100, curSY - 1, {
    align: 'right',
    width: rightBoxWidth - 110,
  });
  curSY += 18;

  // Amount Paid & Balance Due
  doc.font(fonts.regular).fontSize(8).fillColor(grayLight).text('Amount Paid :', rightBoxX + 10, curSY);
  doc.font(fonts.bold).fillColor('#059669').text(`₹${invoice.amountPaid}`, rightBoxX + 100, curSY, {
    align: 'right',
    width: rightBoxWidth - 110,
  });
  curSY += 14;

  if (Number(invoice.outstandingAmount?.toString() || 0) > 0) {
    doc.font(fonts.bold).fontSize(8.5).fillColor('#DC2626').text(`Balance Due : ₹${invoice.outstandingAmount}`, rightBoxX + 10, curSY);
  }

  // ── Bottom Signatory & Appreciation Footer ─────────────────
  const quoteY = 740;

  // Left terms / E.&O.E.
  doc.font(fonts.regular).fontSize(7.5).fillColor(grayLight).text('E. & O.E.', margin, quoteY - 14);
  doc.text('Amount Of Tax Subject To Reverse Charges: NO', margin, quoteY - 4);

  // Right Signatory
  doc.font(fonts.bold).fontSize(8.5).fillColor(grayDark).text(`FOR ${business.name}`, margin, quoteY - 16, {
    align: 'right',
    width: contentWidth,
  });
  doc.font(fonts.regular).fontSize(7.5).fillColor(grayLight).text('Authorised Signatory', margin, quoteY - 4, {
    align: 'right',
    width: contentWidth,
  });

  // Appreciation Banner
  doc.rect(margin, quoteY + 12, contentWidth, 26).fill(lightBg);
  doc
    .font(fonts.bold)
    .fontSize(9.5)
    .fillColor(primaryColor)
    .text(
      '“Thank you for buying the goods here. Visit again.”',
      margin + 10,
      quoteY + 20,
      { align: 'center', width: contentWidth - 20 }
    );

  return doc;
}
