import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Receipt,
  Search,
  Plus,
  Minus,
  Trash2,
  User,
  Phone,
  MapPin,
  FileText,
  CheckCircle2,
  Printer,
  RotateCcw,
  AlertCircle,
  CreditCard,
  Banknote,
  Split,
  Share2,
  Download,
  Send,
  Tag,
  X,
  Lock,
} from 'lucide-react';
import Decimal from 'decimal.js';
import { productService } from '../services/productService';
import { invoiceService } from '../services/invoiceService';
import { customerService } from '../services/customerService';
import { useAuth } from '../contexts/AuthContext';
import { numberToIndianWords } from '../utils/numberToWords';
import {
  INDIAN_MOBILE_REGEX,
  isPacketProduct,
  resolveProductType,
  computeDiscountPreview,
  computeBillDiscountPreview,
  formatDiscountLabel,
} from '../utils/discount';
import type { Product } from '../types/product';
import type { CartItem, Invoice } from '../types/invoice';
import type { Customer, CustomerType, DiscountType } from '../types/customer';

export default function NewBillPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';
  const rebillHandledRef = useRef(false);
  const [deletingCompleted, setDeletingCompleted] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');

  // Customer state
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerGstNumber, setCustomerGstNumber] = useState('');
  const [customerType, setCustomerType] = useState<CustomerType>('Individual');

  // Smart autocomplete state
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Customer[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchingCustomers, setSearchingCustomers] = useState(false);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [customerNotice, setCustomerNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const suggestionsContainerRef = useRef<HTMLDivElement | null>(null);

  // Cart & discount editor state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [openDiscountEditorId, setOpenDiscountEditorId] = useState<string | null>(null);
  const [showBillDiscountEditor, setShowBillDiscountEditor] = useState(false);
  const [billDiscountType, setBillDiscountType] = useState<DiscountType>('none');
  const [billDiscountValue, setBillDiscountValue] = useState<string>('');

  // Payment state
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'split'>('cash');
  const [cashAmount, setCashAmount] = useState<string>('');
  const [upiAmount, setUpiAmount] = useState<string>('');
  const [upiReference, setUpiReference] = useState<string>('');

  // Submission & Success state
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);
  const [whatsappAdminUrl, setWhatsappAdminUrl] = useState<string>('');
  const [whatsappCustomerUrl, setWhatsappCustomerUrl] = useState<string>('');
  const [billFontStyle, setBillFontStyle] = useState<'times' | 'sans' | 'georgia' | 'courier'>('times');

  // Load products catalogue
  useEffect(() => {
    productService
      .listProducts({ limit: 100 })
      .then((data) => setProducts(data.products.filter((p) => p.isActive)))
      .catch((err) => console.error('Failed to load products', err));
  }, []);

  // Pre-load customer & items when arriving from "Delete & Edit Items" on Past Invoices
  useEffect(() => {
    const state = location.state as {
      rebill?: {
        customerId?: string | null;
        customerName: string;
        customerMobile: string;
        customerAddress?: string;
        customerGstNumber?: string;
        lines: Array<{
          productId: string;
          quantity: number;
          discountType?: DiscountType;
          discountValue?: string;
        }>;
        deletedInvoiceNumber?: string;
      };
    } | null;

    if (!state?.rebill || products.length === 0 || rebillHandledRef.current) return;
    rebillHandledRef.current = true;
    const rb = state.rebill;

    setCustomerName(rb.customerName);
    setCustomerMobile(rb.customerMobile);
    setCustomerAddress(rb.customerAddress || '');
    setCustomerGstNumber(rb.customerGstNumber || '');
    setCustomerNotice({
      type: 'ok',
      text: `Deleted ${rb.deletedInvoiceNumber || 'previous bill'} and restored stock. Edit/add items below and finalize the new bill.`,
    });

    if (rb.customerMobile) {
      customerService
        .lookupByMobile(rb.customerMobile)
        .then((c) => {
          if (c) setSelectedCustomer(c);
        })
        .catch(() => {});
    }

    const restoredCart: CartItem[] = [];
    for (const line of rb.lines) {
      const p = products.find((prod) => prod._id === line.productId);
      if (!p) continue;
      const prodType = resolveProductType(p);
      const isPkt = prodType === 'packet';
      const discType: DiscountType = isPkt && line.discountType ? line.discountType : 'none';
      const discVal = isPkt && line.discountValue ? String(line.discountValue) : '0';
      const prev = computeDiscountPreview(p.sellingPrice, line.quantity, discType, discVal);
      restoredCart.push({
        productId: p._id,
        name: p.name,
        productType: prodType,
        unit: p.packType || prodType,
        originalPrice: p.sellingPrice,
        sellingPrice: prev.valid ? prev.finalUnitPrice : p.sellingPrice,
        discountType: discType,
        discountValue: discVal,
        discountSource: discType !== 'none' && Number(discVal) > 0 ? 'override' : 'none',
        saveAsDefault: false,
        gstRate:
          p.gstRate !== null && p.gstRate !== undefined
            ? p.gstRate
            : (p.cgstRate ?? 2.5) + (p.sgstRate ?? 2.5),
        quantity: line.quantity,
        availableStock: p.stock,
      });
    }
    setCart(restoredCart);
    // Clear navigation state so refreshing won't re-trigger
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate, products]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (suggestionsContainerRef.current && !suggestionsContainerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced smart customer search (name, mobile, address, GSTIN)
  useEffect(() => {
    const q = activeSearchQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setSearchingCustomers(false);
      return;
    }

    const timer = setTimeout(async () => {
      setSearchingCustomers(true);
      try {
        const matches = await customerService.searchCustomers(q);
        setSuggestions(matches);
        setShowSuggestions(true);
      } catch (err) {
        console.error('Customer search error', err);
      } finally {
        setSearchingCustomers(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [activeSearchQuery]);

  // Helper: apply a customer's saved packet discounts to a cart item (never touches jar items or manual overrides)
  const applyCustomerDiscountToItem = (item: CartItem, cust: Customer | null): CartItem => {
    if (item.productType !== 'packet') {
      return {
        ...item,
        sellingPrice: item.originalPrice,
        discountType: 'none',
        discountValue: '0',
        discountSource: 'none',
        saveAsDefault: false,
      };
    }

    // Preserve explicit manual override made during this bill
    if (item.discountSource === 'override') {
      return item;
    }

    const saved = cust?.defaultDiscounts?.find((d) => d.productId === item.productId);
    if (saved) {
      const preview = computeDiscountPreview(
        item.originalPrice,
        item.quantity,
        saved.discountType,
        saved.discountValue
      );
      if (preview.valid) {
        return {
          ...item,
          sellingPrice: preview.finalUnitPrice,
          discountType: saved.discountType,
          discountValue: saved.discountValue,
          discountSource: 'saved',
          saveAsDefault: false,
        };
      }
    }

    return {
      ...item,
      sellingPrice: item.originalPrice,
      discountType: 'none',
      discountValue: '0',
      discountSource: 'none',
      saveAsDefault: false,
    };
  };

  // Select an existing customer from autocomplete dropdown
  const handleSelectCustomer = (cust: Customer) => {
    setSelectedCustomer(cust);
    setCustomerName(cust.name);
    setCustomerMobile(cust.mobile);
    setCustomerAddress(cust.address || '');
    setCustomerGstNumber(cust.gstNumber || '');
    setCustomerType(cust.customerType || 'Individual');
    setShowSuggestions(false);
    setActiveSearchQuery('');
    setCustomerNotice({
      type: 'ok',
      text: `Autofilled ${cust.name}${cust.defaultDiscounts?.length ? ` · ${cust.defaultDiscounts.length} saved packet discount(s) applied` : ''}`,
    });
    setCart((prev) => prev.map((item) => applyCustomerDiscountToItem(item, cust)));
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    setCustomerName('');
    setCustomerMobile('');
    setCustomerAddress('');
    setCustomerGstNumber('');
    setCustomerType('Individual');
    setActiveSearchQuery('');
    setSuggestions([]);
    setShowSuggestions(false);
    setCustomerNotice(null);
    setCart((prev) => prev.map((item) => applyCustomerDiscountToItem(item, null)));
  };

  const handleMobileChange = async (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 10);
    setCustomerMobile(digits);
    setCustomerNotice(null);
    if (selectedCustomer && digits !== selectedCustomer.mobile) {
      setSelectedCustomer(null);
    }
    if (digits.length >= 3) {
      setActiveSearchQuery(digits);
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }

    // Exact match auto-fill when 10 digits typed
    if (digits.length === 10) {
      try {
        const exact = await customerService.lookupByMobile(digits);
        if (exact) {
          handleSelectCustomer(exact);
        }
      } catch {
        // Ignore lookup error silently while typing
      }
    }
  };

  const handleNameChange = (val: string) => {
    setCustomerName(val);
    setCustomerNotice(null);
    if (val.trim().length >= 2) {
      setActiveSearchQuery(val);
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }
  };

  const handleAddressChange = (val: string) => {
    setCustomerAddress(val);
    if (!selectedCustomer && val.trim().length >= 3) {
      setActiveSearchQuery(val);
    }
  };

  const handleQuickCreateCustomer = async () => {
    setCustomerNotice(null);
    const cleanedMobile = customerMobile.trim();
    if (!customerName.trim() || customerName.trim().length < 2) {
      setCustomerNotice({ type: 'err', text: 'Enter customer name (min 2 chars) before saving.' });
      return;
    }
    if (!INDIAN_MOBILE_REGEX.test(cleanedMobile)) {
      setCustomerNotice({ type: 'err', text: 'Enter a valid 10-digit Indian mobile number starting with 6-9.' });
      return;
    }
    const cleanedGst = customerGstNumber.trim().toUpperCase();

    setCreatingCustomer(true);
    try {
      const created = await customerService.createCustomer({
        name: customerName.trim(),
        mobile: cleanedMobile,
        address: customerAddress.trim(),
        gstNumber: cleanedGst,
        customerType,
      });
      handleSelectCustomer(created);
      setCustomerNotice({ type: 'ok', text: `Saved new customer "${created.name}" to database.` });
    } catch (err: unknown) {
      setCustomerNotice({ type: 'err', text: (err as Error).message || 'Could not create customer' });
    } finally {
      setCreatingCustomer(false);
    }
  };

  // Filtered catalogue for quick add
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (p.sapCode && p.sapCode.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchesCat = !selectedCategory || p.category === selectedCategory;
      return matchesSearch && matchesCat;
    });
  }, [products, searchQuery, selectedCategory]);

  const categories = useMemo(() => {
    return Array.from(new Set(products.map((p) => p.category)));
  }, [products]);

  // Cart operations
  const addToCart = (product: Product) => {
    setErrorMessage(null);
    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product._id);
      if (existing) {
        if (existing.quantity >= product.stock) {
          setErrorMessage(`Cannot add more: only ${product.stock} units available in stock.`);
          return prev;
        }
        return prev.map((item) =>
          item.productId === product._id ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      if (product.stock < 1) {
        setErrorMessage(`"${product.name}" is out of stock.`);
        return prev;
      }

      const prodType = resolveProductType(product);
      const baseItem: CartItem = {
        productId: product._id,
        name: product.name,
        productType: prodType,
        unit: product.packType || prodType,
        originalPrice: product.sellingPrice,
        sellingPrice: product.sellingPrice,
        discountType: 'none',
        discountValue: '0',
        discountSource: 'none',
        saveAsDefault: false,
        gstRate:
          product.gstRate !== null && product.gstRate !== undefined
            ? product.gstRate
            : (product.cgstRate ?? 2.5) + (product.sgstRate ?? 2.5),
        quantity: 1,
        availableStock: product.stock,
      };

      return [...prev, applyCustomerDiscountToItem(baseItem, selectedCustomer)];
    });
  };

  const updateQuantity = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId === productId) {
            const newQty = item.quantity + delta;
            if (newQty > item.availableStock) {
              setErrorMessage(`Cannot exceed available stock of ${item.availableStock} units.`);
              return item;
            }
            return newQty > 0 ? { ...item, quantity: newQty } : null;
          }
          return item;
        })
        .filter((item): item is CartItem => item !== null)
    );
  };

  const updateItemDiscount = (
    productId: string,
    discountType: DiscountType,
    discountValue: string,
    saveAsDefault: boolean
  ) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.productId !== productId || item.productType !== 'packet') return item;

        if (discountType === 'none') {
          return {
            ...item,
            discountType: 'none',
            discountValue: '0',
            sellingPrice: item.originalPrice,
            discountSource: 'override',
            saveAsDefault,
          };
        }

        const preview = computeDiscountPreview(
          item.originalPrice,
          item.quantity,
          discountType,
          discountValue
        );
        return {
          ...item,
          discountType,
          discountValue,
          sellingPrice: preview.valid ? preview.finalUnitPrice : item.originalPrice,
          discountSource: 'override',
          saveAsDefault,
        };
      })
    );
  };

  const resetItemToSavedOrNormal = (productId: string) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;
        const cleared: CartItem = { ...item, discountSource: 'none', saveAsDefault: false };
        return applyCustomerDiscountToItem(cleared, selectedCustomer);
      })
    );
    setOpenDiscountEditorId(null);
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
    if (openDiscountEditorId === productId) setOpenDiscountEditorId(null);
  };

  // Safe Financial Calculations (decimal.js) — exact discount + GST decomposition
  const calculations = useMemo(() => {
    let subtotalOriginal = new Decimal(0);
    let totalDiscount = new Decimal(0);
    let subtotalTaxable = new Decimal(0);
    let totalCgst = new Decimal(0);
    let totalSgst = new Decimal(0);
    let grandTotal = new Decimal(0);
    let hasUnconfirmedGst = false;
    let hasInvalidDiscount = false;

    const linePreviews = new Map<string, ReturnType<typeof computeDiscountPreview>>();

    cart.forEach((item) => {
      const evalRes =
        item.productType === 'packet'
          ? computeDiscountPreview(item.originalPrice, item.quantity, item.discountType, item.discountValue)
          : computeDiscountPreview(item.originalPrice, item.quantity, 'none', '0');

      linePreviews.set(item.productId, evalRes);
      if (!evalRes.valid) {
        hasInvalidDiscount = true;
      }

      const origLine = new Decimal(evalRes.originalLineTotal);
      const lineGross = new Decimal(evalRes.finalLineTotal);
      const lineDisc = new Decimal(evalRes.discountLineTotal);

      subtotalOriginal = subtotalOriginal.plus(origLine);
      totalDiscount = totalDiscount.plus(lineDisc);
      grandTotal = grandTotal.plus(lineGross);

      if (item.gstRate === null || item.gstRate === undefined) {
        hasUnconfirmedGst = true;
      } else {
        const gstRateDec = new Decimal(item.gstRate);
        const taxable = lineGross
          .dividedBy(new Decimal(1).plus(gstRateDec.dividedBy(100)))
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const totalTax = lineGross.minus(taxable);
        const cgst = totalTax.dividedBy(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const sgst = totalTax.minus(cgst).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

        subtotalTaxable = subtotalTaxable.plus(taxable);
        totalCgst = totalCgst.plus(cgst);
        totalSgst = totalSgst.plus(sgst);
      }
    });

    const preBillTotal = grandTotal;
    const billDiscPreview = computeBillDiscountPreview(
      preBillTotal.toFixed(2),
      billDiscountType,
      billDiscountValue
    );
    if (!billDiscPreview.valid) {
      hasInvalidDiscount = true;
    }

    const billDiscountAmount = new Decimal(billDiscPreview.billDiscountAmount);
    const finalGrandTotal = new Decimal(billDiscPreview.finalGrandTotal);

    if (billDiscountAmount.greaterThan(0) && preBillTotal.greaterThan(0)) {
      const ratio = finalGrandTotal.dividedBy(preBillTotal);
      subtotalTaxable = subtotalTaxable.times(ratio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const remainingTax = finalGrandTotal.minus(subtotalTaxable);
      totalCgst = remainingTax.dividedBy(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      totalSgst = remainingTax.minus(totalCgst).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    const combinedTotalDiscount = totalDiscount.plus(billDiscountAmount);

    return {
      subtotalOriginal: subtotalOriginal.toFixed(2),
      itemDiscountTotal: totalDiscount.toFixed(2),
      preBillTotal: preBillTotal.toFixed(2),
      billDiscountAmount: billDiscountAmount.toFixed(2),
      billDiscountPreview: billDiscPreview,
      totalDiscount: combinedTotalDiscount.toFixed(2),
      subtotalTaxable: subtotalTaxable.toFixed(2),
      totalCgst: totalCgst.toFixed(2),
      totalSgst: totalSgst.toFixed(2),
      grandTotal: finalGrandTotal.toFixed(2),
      hasUnconfirmedGst,
      hasInvalidDiscount,
      linePreviews,
    };
  }, [cart, billDiscountType, billDiscountValue]);

  // Sync default cash/upi amount with grand total when cart changes
  useEffect(() => {
    if (paymentMethod === 'cash') {
      setCashAmount(calculations.grandTotal);
      setUpiAmount('0.00');
    } else if (paymentMethod === 'upi') {
      setUpiAmount(calculations.grandTotal);
      setCashAmount('0.00');
    }
  }, [calculations.grandTotal, paymentMethod]);

  const outstandingBalance = useMemo(() => {
    const total = new Decimal(calculations.grandTotal || '0');
    const cash = new Decimal(cashAmount || '0');
    const upi = new Decimal(upiAmount || '0');
    let paid: Decimal;
    if (paymentMethod === 'cash') paid = cash;
    else if (paymentMethod === 'upi') paid = upi;
    else paid = cash.plus(upi);

    const diff = total.minus(paid);
    return diff.greaterThan(0) ? diff.toFixed(2) : '0.00';
  }, [calculations.grandTotal, cashAmount, upiAmount, paymentMethod]);

  // Handle final checkout
  const handleFinalizeBill = async () => {
    setErrorMessage(null);

    if (cart.length === 0) {
      setErrorMessage('Please add at least one product to the cart.');
      return;
    }

    if (!customerName.trim() || customerName.trim().length < 2) {
      setErrorMessage('Customer name is mandatory (minimum 2 characters).');
      return;
    }

    const cleanedMobile = customerMobile.trim();
    if (!INDIAN_MOBILE_REGEX.test(cleanedMobile)) {
      setErrorMessage(
        'Customer mobile number is MANDATORY. Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
      );
      return;
    }

    const cleanedGst = customerGstNumber.trim().toUpperCase();

    if (calculations.hasInvalidDiscount) {
      setErrorMessage('One or more packet discount values are invalid. Please correct them before billing.');
      return;
    }

    if (calculations.hasUnconfirmedGst) {
      setErrorMessage(
        'One or more items in the cart do not have a confirmed GST rate. Live billing is blocked until an accountant confirms the tax rate.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey = crypto.randomUUID();

      const result = await invoiceService.createInvoice({
        idempotencyKey,
        customerId: selectedCustomer?._id || null,
        customerName: customerName.trim(),
        customerMobile: cleanedMobile,
        customerAddress: customerAddress.trim() || null,
        customerGstNumber: cleanedGst || null,
        customerType,
        lines: cart.map((item) => {
          const isPkt = item.productType === 'packet';
          const shouldSendDiscount = isPkt && (item.discountSource === 'override' || item.discountSource === 'saved');
          return {
            productId: item.productId,
            quantity: item.quantity,
            sellingPrice: item.sellingPrice,
            ...(shouldSendDiscount
              ? {
                  discountType: item.discountType,
                  discountValue: item.discountValue || '0',
                  saveAsDefault: isAdmin ? item.saveAsDefault : false,
                }
              : {}),
          };
        }),
        ...(isAdmin && billDiscountType !== 'none' && Number(billDiscountValue) > 0
          ? {
              billDiscount: {
                type: billDiscountType,
                value: billDiscountValue,
              },
            }
          : {}),
        payment: {
          method: paymentMethod,
          cashAmount: paymentMethod === 'upi' ? '0.00' : cashAmount || '0.00',
          upiAmount: paymentMethod === 'cash' ? '0.00' : upiAmount || '0.00',
          upiReference: upiReference || null,
        },
      });

      setCompletedInvoice(result.invoice);
      setWhatsappAdminUrl(
        result.whatsappAdminUrl ||
          `https://wa.me/919597038755?text=${encodeURIComponent(
            `INAAYA ENTERPRISES Invoice ${result.invoice.invoiceNumber} - Total: ₹${result.invoice.grandTotal}`
          )}`
      );
      setWhatsappCustomerUrl(
        result.whatsappCustomerUrl ||
          `https://wa.me/91${cleanedMobile}?text=${encodeURIComponent(
            `Dear ${customerName}, Thank you for shopping with INAAYA ENTERPRISES! Your invoice ${result.invoice.invoiceNumber} for ₹${result.invoice.grandTotal} has been generated.`
          )}`
      );
    } catch (err: unknown) {
      setErrorMessage((err as Error).message || 'Failed to finalize bill');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartNewBill = () => {
    setCart([]);
    handleClearCustomer();
    setCashAmount('');
    setUpiAmount('');
    setUpiReference('');
    setCompletedInvoice(null);
    setWhatsappAdminUrl('');
    setWhatsappCustomerUrl('');
    setErrorMessage(null);
    setOpenDiscountEditorId(null);
    setShowBillDiscountEditor(false);
    setBillDiscountType('none');
    setBillDiscountValue('');
  };

  const handleDownloadPdf = () => {
    if (!completedInvoice) return;
    const pdfFont = billFontStyle === 'courier' ? 'courier' : billFontStyle === 'sans' ? 'helvetica' : 'times';
    window.open(`/api/invoices/${completedInvoice._id}/pdf?font=${pdfFont}`, '_blank');
  };

  const handleDeleteAndEditCompleted = async () => {
    if (!completedInvoice) return;
    const confirmed = window.confirm(
      `Delete bill ${completedInvoice.invoiceNumber} and restore all product quantities to stock so you can edit/add items?`
    );
    if (!confirmed) return;

    setDeletingCompleted(true);
    setErrorMessage(null);
    try {
      await invoiceService.deleteInvoice(completedInvoice._id, 'Deleted immediately to edit/add items');
      const refreshed = await productService.listProducts({ limit: 100 });
      const activeProds = refreshed.products.filter((p) => p.isActive);
      setProducts(activeProds);
      setCart((prev) =>
        prev.map((item) => {
          const fresh = activeProds.find((p) => p._id === item.productId);
          return fresh ? { ...item, availableStock: fresh.stock } : item;
        })
      );
      if (customerMobile) {
        const cust = await customerService.lookupByMobile(customerMobile).catch(() => null);
        if (cust) setSelectedCustomer(cust);
      }
      setCustomerNotice({
        type: 'ok',
        text: `Deleted ${completedInvoice.invoiceNumber}, restored stock, and rolled back customer totals. Modify items and finalize again.`,
      });
      setCompletedInvoice(null);
    } catch (err: unknown) {
      setErrorMessage((err as Error).message || 'Failed to delete bill');
    } finally {
      setDeletingCompleted(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Top Banner */}
      <div className="flex items-center justify-between no-print">
        <div className="flex items-center gap-3">
          <Receipt className="text-primary" size={28} />
          <div>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">Point of Sale &amp; New Bill</h2>
            <p className="text-xs text-gray-500">
              Smart customer autofill &amp; packet-only customer discounts
            </p>
          </div>
        </div>

        {cart.length > 0 && (
          <button
            onClick={handleStartNewBill}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-lg transition min-h-touch"
          >
            <RotateCcw size={15} />
            <span>Reset Bill</span>
          </button>
        )}
      </div>

      {errorMessage && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-center gap-2 no-print">
          <AlertCircle size={20} className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start no-print">
        {/* Left Column: Customer & Cart (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {/* Customer Details Card with Smart Debounced Autocomplete */}
          <div
            ref={suggestionsContainerRef}
            className="bg-white p-4 rounded-2xl border border-primary-light shadow-sm space-y-3 relative"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Customer Details
              </h3>
              <div className="flex items-center gap-2">
                {searchingCustomers && (
                  <span className="text-[11px] text-primary animate-pulse font-medium">
                    Searching customers...
                  </span>
                )}
                {selectedCustomer && (
                  <button
                    type="button"
                    onClick={handleClearCustomer}
                    className="text-[11px] text-gray-500 hover:text-red-600 font-semibold flex items-center gap-1"
                  >
                    <X size={12} /> Change Customer
                  </button>
                )}
              </div>
            </div>

            {/* Smart Search Dropdown */}
            {showSuggestions && activeSearchQuery.trim().length >= 2 && (
              <div className="bg-white border border-primary/20 rounded-xl shadow-lg overflow-hidden z-30 max-h-60 overflow-y-auto">
                {suggestions.length > 0 ? (
                  <div className="divide-y divide-gray-100">
                    {suggestions.map((s) => (
                      <button
                        key={s._id}
                        type="button"
                        onClick={() => handleSelectCustomer(s)}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-primary-light/40 transition flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-gray-900 flex items-center gap-2 flex-wrap">
                            <span>{s.name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-semibold">
                              {s.customerType || 'Individual'}
                            </span>
                            {s.defaultDiscounts?.length > 0 && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">
                                {s.defaultDiscounts.length} saved rate(s)
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-600 mt-0.5 flex flex-wrap gap-x-3">
                            <span className="font-mono font-semibold">+91 {s.mobile}</span>
                            {s.address && <span className="truncate max-w-[200px]">{s.address}</span>}
                          </div>
                        </div>
                        <div className="text-right shrink-0 text-[10px]">
                          {s.gstNumber ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">
                              GST Available
                            </span>
                          ) : (
                            <span className="text-gray-400">No GST</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  !searchingCustomers && (
                    <div className="px-4 py-3 text-xs text-gray-500 flex items-center justify-between gap-2">
                      <span>No matching customer found for "{activeSearchQuery}". Fill details to create one.</span>
                      {INDIAN_MOBILE_REGEX.test(customerMobile) && customerName.trim().length >= 2 && (
                        <button
                          type="button"
                          onClick={handleQuickCreateCustomer}
                          disabled={creatingCustomer}
                          className="px-2.5 py-1 bg-primary text-white rounded-lg font-bold shrink-0"
                        >
                          {creatingCustomer ? 'Saving...' : '+ Save New'}
                        </button>
                      )}
                    </div>
                  )
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Mandatory Mobile */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Mobile Number <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    value={customerMobile}
                    onChange={(e) => handleMobileChange(e.target.value)}
                    onFocus={() => customerMobile.length >= 3 && setShowSuggestions(true)}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-sm font-semibold focus:outline-none focus:border-primary focus:bg-white"
                    placeholder="10-digit Mobile (e.g. 9876543210)"
                  />
                </div>
              </div>

              {/* Mandatory Customer Name */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Customer / Shop Name <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    onFocus={() => customerName.trim().length >= 2 && setShowSuggestions(true)}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-sm focus:outline-none focus:border-primary focus:bg-white"
                    placeholder="Inaaya"
                  />
                </div>
              </div>

              {/* Optional Address */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Address <span className="font-normal text-gray-400">(Optional)</span>
                </label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
                  <input
                    type="text"
                    value={customerAddress}
                    onChange={(e) => handleAddressChange(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-sm focus:outline-none focus:border-primary focus:bg-white"
                    placeholder="City / Shop address"
                  />
                </div>
              </div>

              {/* Optional GST Number */}
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  GST Number <span className="font-normal text-gray-400">(Optional)</span>
                </label>
                <div className="relative">
                  <FileText className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
                  <input
                    type="text"
                    value={customerGstNumber}
                    onChange={(e) => setCustomerGstNumber(e.target.value.toUpperCase())}
                    className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-sm font-mono uppercase focus:outline-none focus:border-primary focus:bg-white"
                    placeholder="Leave empty if none"
                  />
                </div>
              </div>
            </div>

            {/* Customer Type + Quick Save for New Customer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-gray-500 font-medium">Type:</span>
                {(['Retailer', 'Individual', 'Other'] as CustomerType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCustomerType(t)}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                      customerType === t
                        ? 'bg-primary text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {!selectedCustomer && INDIAN_MOBILE_REGEX.test(customerMobile) && customerName.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={handleQuickCreateCustomer}
                  disabled={creatingCustomer}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  {creatingCustomer ? 'Saving...' : '+ Save customer now'}
                </button>
              )}
            </div>

            {/* Status Banners */}
            {customerNotice && (
              <div
                className={`p-2.5 rounded-xl text-xs flex items-center justify-between ${
                  customerNotice.type === 'ok'
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border border-red-200 text-red-700'
                }`}
              >
                <span>{customerNotice.text}</span>
              </div>
            )}

            {selectedCustomer ? (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between flex-wrap gap-1">
                <span>
                  ✓ <strong>Returning Customer</strong> • Lifetime Purchases:{' '}
                  <strong>₹{selectedCustomer.totalPurchaseAmount}</strong> ({selectedCustomer.totalInvoicesCount} past bills)
                </span>
                <span className="text-[10px] bg-emerald-200/80 px-2 py-0.5 rounded-full font-bold">
                  {selectedCustomer.defaultDiscounts?.length || 0} saved discount(s)
                </span>
              </div>
            ) : (
              INDIAN_MOBILE_REGEX.test(customerMobile) && (
                <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800">
                  <strong>New Customer</strong>: Will be automatically saved to the customer database upon finalizing bill.
                </div>
              )
            )}
          </div>

          {/* Active Cart Items with Packet-Only Discount Controls */}
          <div className="bg-white p-4 rounded-2xl border border-primary-light shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Cart Items ({cart.length})
              </h3>
              {cart.length > 0 && (
                <span className="text-xs font-bold text-primary">Total: ₹{calculations.grandTotal}</span>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-12 text-center text-gray-400 space-y-2">
                <Receipt className="mx-auto text-gray-300" size={40} />
                <p className="text-sm">Cart is empty. Select items from the catalogue on the right.</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100 max-h-[460px] overflow-y-auto">
                {cart.map((item) => {
                  const isPacket = item.productType === 'packet';
                  const preview = calculations.linePreviews.get(item.productId)!;
                  const hasDiscount = Number(preview.discountLineTotal) > 0;
                  const isEditorOpen = openDiscountEditorId === item.productId;

                  return (
                    <div key={item.productId} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-sm text-gray-900 truncate">{item.name}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isPacket
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {isPacket ? 'Packet' : item.productType === 'jar' ? 'Jar · Fixed' : 'Fixed'}
                            </span>
                            {hasDiscount && item.discountSource === 'saved' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-light text-primary font-bold">
                                Saved Rate
                              </span>
                            )}
                            {hasDiscount && item.discountSource === 'override' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                                Override
                              </span>
                            )}
                          </div>

                          <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-2 flex-wrap">
                            {hasDiscount ? (
                              <>
                                <span className="line-through text-gray-400">₹{preview.normalUnitPrice}</span>
                                <span className="font-bold text-emerald-700">₹{preview.finalUnitPrice}</span>
                                <span className="text-[11px] text-emerald-700">
                                  ({formatDiscountLabel(item.discountType, item.discountValue)})
                                </span>
                              </>
                            ) : (
                              <span>₹{preview.normalUnitPrice} / {item.unit}</span>
                            )}
                            <span>· GST {item.gstRate ?? 5}%</span>
                          </div>

                          {/* Packet-Only Discount Toggle (Admin) OR Fixed Notice for Jar */}
                          <div className="mt-1 flex items-center gap-2">
                            {isPacket ? (
                              isAdmin ? (
                                <button
                                  type="button"
                                  onClick={() => setOpenDiscountEditorId(isEditorOpen ? null : item.productId)}
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
                                >
                                  <Tag size={12} />
                                  {isEditorOpen
                                    ? 'Hide Discount'
                                    : hasDiscount
                                    ? 'Edit Discount'
                                    : 'Apply Discount'}
                                </button>
                              ) : hasDiscount ? (
                                <span className="text-[11px] text-emerald-700 font-medium">
                                  Customer saved rate applied automatically
                                </span>
                              ) : null
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-gray-400">
                                <Lock size={11} /> No discounts allowed on {item.productType} items
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Touch Quantity Controls */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.productId, -1)}
                            className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 flex items-center justify-center min-h-touch min-w-touch"
                          >
                            <Minus size={15} />
                          </button>
                          <span className="w-7 text-center font-bold text-sm text-gray-900">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.productId, 1)}
                            className="w-8 h-8 rounded-lg bg-primary-light hover:bg-primary/20 text-primary flex items-center justify-center min-h-touch min-w-touch"
                          >
                            <Plus size={15} />
                          </button>
                        </div>

                        {/* Line Total */}
                        <div className="text-right shrink-0 w-24">
                          {hasDiscount && (
                            <div className="text-[10px] text-gray-400 line-through">
                              ₹{preview.originalLineTotal}
                            </div>
                          )}
                          <div className="font-bold text-sm text-gray-900">₹{preview.finalLineTotal}</div>
                          {hasDiscount && (
                            <div className="text-[10px] font-bold text-emerald-700">
                              -₹{preview.discountLineTotal}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.productId)}
                            className="text-gray-400 hover:text-red-500 p-1"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* Inline Packet-Only Discount Editor (Admin Only) */}
                      {isPacket && isAdmin && isEditorOpen && (
                        <div className="p-3 bg-primary-light/25 border border-primary/20 rounded-xl space-y-2.5 text-xs">
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                { id: 'fixed_price', label: 'Option A: ₹ Price' },
                                { id: 'percentage', label: 'Option B: % Off' },
                                { id: 'fixed_amount', label: 'Option C: ₹ Off' },
                                { id: 'none', label: 'Normal Price' },
                              ] as Array<{ id: DiscountType; label: string }>
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  updateItemDiscount(
                                    item.productId,
                                    opt.id,
                                    opt.id === 'fixed_price'
                                      ? item.sellingPrice
                                      : opt.id === 'none'
                                      ? '0'
                                      : item.discountType === opt.id
                                      ? item.discountValue
                                      : '',
                                    item.saveAsDefault
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg font-bold transition ${
                                  item.discountType === opt.id
                                    ? 'bg-primary text-white'
                                    : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {item.discountType !== 'none' && (
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={item.discountValue}
                                onChange={(e) =>
                                  updateItemDiscount(
                                    item.productId,
                                    item.discountType,
                                    e.target.value,
                                    item.saveAsDefault
                                  )
                                }
                                className="w-full sm:w-36 px-3 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 focus:outline-none focus:border-primary"
                                placeholder={
                                  item.discountType === 'fixed_price'
                                    ? 'e.g. 35.00'
                                    : item.discountType === 'percentage'
                                    ? 'e.g. 5'
                                    : 'e.g. 2.50'
                                }
                              />
                              <div className="flex-1 text-[11px]">
                                {preview.valid ? (
                                  <span className="text-emerald-800 font-semibold">
                                    ₹{preview.normalUnitPrice} → <strong>₹{preview.finalUnitPrice}</strong> / pkt
                                    {' '}(Save ₹{preview.discountLineTotal} total)
                                  </span>
                                ) : (
                                  <span className="text-red-600 font-semibold">{preview.error}</span>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-primary/10">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-semibold text-gray-700">
                              <input
                                type="checkbox"
                                checked={item.saveAsDefault}
                                onChange={(e) =>
                                  updateItemDiscount(
                                    item.productId,
                                    item.discountType,
                                    item.discountValue,
                                    e.target.checked
                                  )
                                }
                                className="rounded accent-primary"
                              />
                              <span>Save this discount for future bills (this customer)</span>
                            </label>

                            <button
                              type="button"
                              onClick={() => resetItemToSavedOrNormal(item.productId)}
                              className="text-[11px] text-gray-500 hover:text-primary font-semibold"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* GST & Totals Summary Panel */}
          {cart.length > 0 && (
            <div className="bg-white p-5 rounded-2xl border border-primary-light shadow-sm space-y-4">
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                Tax &amp; Bill Breakdown
              </h3>

              <div className="space-y-2 text-sm">
                {(Number(calculations.itemDiscountTotal) > 0 || Number(calculations.billDiscountAmount) > 0) && (
                  <div className="flex justify-between text-gray-600">
                    <span>Normal Total (Before Discount):</span>
                    <span className="font-medium">₹{calculations.subtotalOriginal}</span>
                  </div>
                )}
                {Number(calculations.itemDiscountTotal) > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold text-xs">
                    <span>Item Discounts (Packet Items):</span>
                    <span>-₹{calculations.itemDiscountTotal}</span>
                  </div>
                )}
                {Number(calculations.billDiscountAmount) > 0 && (
                  <div className="flex justify-between text-emerald-700 font-bold">
                    <span>
                      Bill Discount ({formatDiscountLabel(billDiscountType, billDiscountValue)}):
                    </span>
                    <span>-₹{calculations.billDiscountAmount}</span>
                  </div>
                )}

                {/* Overall Total Bill Discount Editor (Admin Only) */}
                {isAdmin && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowBillDiscountEditor((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
                    >
                      <Tag size={13} />
                      <span>
                        {showBillDiscountEditor
                          ? 'Hide Total Bill Discount'
                          : Number(calculations.billDiscountAmount) > 0
                          ? 'Edit Total Bill Discount'
                          : 'Apply Discount on Total Bill'}
                      </span>
                    </button>

                    {showBillDiscountEditor && (
                      <div className="mt-2 p-3 bg-primary-light/25 border border-primary/20 rounded-xl space-y-2.5 text-xs">
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { id: 'fixed_price', label: 'Option A: New Total (₹)' },
                              { id: 'percentage', label: 'Option B: % Off' },
                              { id: 'fixed_amount', label: 'Option C: ₹ Off' },
                              { id: 'none', label: 'No Discount' },
                            ] as Array<{ id: DiscountType; label: string }>
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setBillDiscountType(opt.id);
                                if (opt.id === 'none') {
                                  setBillDiscountValue('');
                                } else if (opt.id === 'fixed_price') {
                                  setBillDiscountValue(calculations.grandTotal);
                                } else if (billDiscountType !== opt.id) {
                                  setBillDiscountValue('');
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                                billDiscountType === opt.id
                                  ? 'bg-primary text-white'
                                  : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {billDiscountType !== 'none' && (
                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={billDiscountValue}
                              onChange={(e) => setBillDiscountValue(e.target.value)}
                              className="w-full sm:w-36 px-3 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 focus:outline-none focus:border-primary"
                              placeholder={
                                billDiscountType === 'fixed_price'
                                  ? `e.g. ${calculations.preBillTotal}`
                                  : billDiscountType === 'percentage'
                                  ? 'e.g. 5'
                                  : 'e.g. 50'
                              }
                            />
                            <div className="flex-1 text-[11px]">
                              {calculations.billDiscountPreview.valid ? (
                                <span className="text-emerald-800 font-semibold">
                                  Subtotal ₹{calculations.preBillTotal} →{' '}
                                  <strong>₹{calculations.billDiscountPreview.finalGrandTotal}</strong>{' '}
                                  (Save ₹{calculations.billDiscountPreview.billDiscountAmount})
                                </span>
                              ) : (
                                <span className="text-red-600 font-semibold">
                                  {calculations.billDiscountPreview.error}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-between text-gray-600">
                  <span>Taxable Subtotal:</span>
                  <span className="font-medium">₹{calculations.subtotalTaxable}</span>
                </div>
                <div className="flex justify-between text-gray-600 text-xs">
                  <span>Central GST (CGST):</span>
                  <span>₹{calculations.totalCgst}</span>
                </div>
                <div className="flex justify-between text-gray-600 text-xs">
                  <span>State GST (SGST):</span>
                  <span>₹{calculations.totalSgst}</span>
                </div>

                <div className="pt-2 border-t border-gray-100 flex justify-between items-center">
                  <span className="font-bold text-base text-gray-900">Grand Total:</span>
                  <span className="font-extrabold text-2xl text-primary">
                    ₹{calculations.grandTotal}
                  </span>
                </div>
              </div>

              {/* Payment Method Selector */}
              <div className="pt-3 border-t border-gray-100 space-y-3">
                <label className="block text-xs font-semibold text-gray-600">Payment Mode</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition min-h-touch ${
                      paymentMethod === 'cash'
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <Banknote size={16} />
                    Cash
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentMethod('upi')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition min-h-touch ${
                      paymentMethod === 'upi'
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <CreditCard size={16} />
                    UPI QR
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentMethod('split')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition min-h-touch ${
                      paymentMethod === 'split'
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    <Split size={16} />
                    Split Pay
                  </button>
                </div>

                {/* Split Payment Fields */}
                {paymentMethod === 'split' && (
                  <div className="grid grid-cols-2 gap-3 pt-2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                    <div>
                      <label className="block text-xs text-gray-600 font-semibold mb-1">Cash Tender</label>
                      <input
                        type="number"
                        step="0.01"
                        value={cashAmount}
                        onChange={(e) => setCashAmount(e.target.value)}
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold"
                        placeholder="0.00"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-600 font-semibold mb-1">UPI Tender</label>
                      <input
                        type="number"
                        step="0.01"
                        value={upiAmount}
                        onChange={(e) => setUpiAmount(e.target.value)}
                        className="w-full p-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold"
                        placeholder="0.00"
                      />
                    </div>
                  </div>
                )}

                {parseFloat(outstandingBalance) > 0 && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs text-amber-800">
                    <span>Remaining Balance Due (Credit):</span>
                    <span className="font-bold text-sm text-red-600">₹{outstandingBalance}</span>
                  </div>
                )}
              </div>

              {/* Checkout Button */}
              <button
                type="button"
                disabled={submitting || calculations.hasInvalidDiscount}
                onClick={handleFinalizeBill}
                className="w-full py-3.5 bg-primary hover:bg-primary-dark text-white rounded-xl font-bold text-base flex items-center justify-center gap-2 shadow-md transition disabled:opacity-50 min-h-touch"
              >
                <CheckCircle2 size={20} />
                <span>{submitting ? 'Finalizing Invoice...' : `Finalize & Bill ₹${calculations.grandTotal}`}</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Column: Product Catalogue (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-primary-light shadow-sm space-y-3">
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                <input
                  type="text"
                  placeholder="Quick search product..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-primary"
                />
              </div>

              {categories.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs">
                  <button
                    onClick={() => setSelectedCategory('')}
                    className={`px-2.5 py-1 rounded-lg shrink-0 font-medium ${
                      !selectedCategory
                        ? 'bg-primary text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    All
                  </button>
                  {categories.map((c) => (
                    <button
                      key={c}
                      onClick={() => setSelectedCategory(c)}
                      className={`px-2.5 py-1 rounded-lg shrink-0 font-medium ${
                        selectedCategory === c
                          ? 'bg-primary text-white'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Product Grid / List */}
            <div className="space-y-2 max-h-[550px] overflow-y-auto pr-1">
              {filteredProducts.map((p) => {
                const isOutOfStock = p.stock <= 0;
                const pkt = isPacketProduct(p);
                const savedRule = pkt
                  ? selectedCustomer?.defaultDiscounts?.find((d) => d.productId === p._id)
                  : undefined;

                return (
                  <button
                    key={p._id}
                    disabled={isOutOfStock}
                    onClick={() => addToCart(p)}
                    className={`w-full p-3 rounded-xl border text-left flex items-center justify-between gap-3 transition min-h-touch ${
                      isOutOfStock
                        ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                        : 'bg-white border-gray-200 hover:border-primary hover:bg-primary-light/20'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-gray-900 truncate flex items-center gap-1.5">
                        <span className="truncate">{p.name}</span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase shrink-0 ${
                            pkt
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {pkt ? 'Packet' : 'Jar'}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {p.netWeight || p.packType} · Stock: {p.stock}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {savedRule ? (
                        <>
                          <div className="text-[10px] text-gray-400 line-through">
                            ₹{parseFloat(p.sellingPrice).toFixed(2)}
                          </div>
                          <div className="font-bold text-sm text-emerald-700">
                            ₹{savedRule.finalSellingPrice}
                          </div>
                        </>
                      ) : (
                        <div className="font-bold text-sm text-primary">
                          ₹{parseFloat(p.sellingPrice).toFixed(2)}
                        </div>
                      )}
                      <span className="text-[10px] text-gray-400 block">+ Add</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ── Bill Finalized Success Modal ── */}
      {completedInvoice && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-xl p-5 sm:p-7 space-y-5 shadow-2xl my-auto">
            <div className="text-center no-print space-y-1">
              <div className="w-12 h-12 bg-primary-light text-primary rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 size={28} />
              </div>
              <h3 className="text-lg font-bold text-gray-900">Bill Finalized &amp; Stored</h3>
              <p className="text-xs text-gray-500">
                Customer record updated in database. Review exact receipt format below:
              </p>
            </div>

            {/* Font Style Selection Toolbar */}
            <div className="no-print bg-gray-50 border border-gray-200 p-2.5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
                <span>Invoice Font Style:</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setBillFontStyle('times')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 transition-all ${
                    billFontStyle === 'times'
                      ? 'bg-primary text-white shadow-sm ring-2 ring-primary/30 font-bold'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <span className="font-serif font-bold">Times</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBillFontStyle('sans')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 transition-all ${
                    billFontStyle === 'sans'
                      ? 'bg-primary text-white shadow-sm ring-2 ring-primary/30 font-bold'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <span className="font-sans font-semibold">Sans</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBillFontStyle('georgia')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 transition-all ${
                    billFontStyle === 'georgia'
                      ? 'bg-primary text-white shadow-sm ring-2 ring-primary/30 font-bold'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <span className="font-georgia font-semibold">Georgia</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBillFontStyle('courier')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-center gap-1 transition-all ${
                    billFontStyle === 'courier'
                      ? 'bg-primary text-white shadow-sm ring-2 ring-primary/30 font-bold'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <span className="font-mono font-semibold">Courier</span>
                </button>
              </div>
            </div>

            {/* Receipt Box */}
            <div
              className={`printable-receipt p-6 border-2 border-dashed border-gray-300 rounded-2xl bg-white text-gray-900 ${
                billFontStyle === 'times'
                  ? 'font-times'
                  : billFontStyle === 'sans'
                  ? 'font-modern-sans'
                  : billFontStyle === 'georgia'
                  ? 'font-georgia'
                  : 'font-courier'
              } text-xs space-y-4`}
            >
              <div className="text-center space-y-1 pb-2 border-b border-primary/20">
                <div className="text-xl font-extrabold tracking-tight text-primary">INAAYA ENTERPRISES</div>
                <div className="text-[11px] text-gray-700 max-w-md mx-auto leading-relaxed">
                  38/185, Pattali Street East , Adivaram , Sivagiripatti , Dindigul , Tamil Nadu - 624601
                </div>
              </div>

              <div className="flex justify-between items-center text-[11px] font-semibold text-gray-800">
                <span>Contact No : 9597038755 , 7010760392</span>
                <span>GSTIN : 33BEWPA6233E1ZO</span>
              </div>

              <div className="flex justify-between items-center text-[11px] font-bold text-primary">
                <span>Customer Name : {completedInvoice.customerName}</span>
                <span>Customer Number : +91 {completedInvoice.customerMobile}</span>
              </div>

              {(completedInvoice.customerAddress || completedInvoice.customerGstNumber) && (
                <div className="flex justify-between items-center text-[10px] text-gray-600 gap-2">
                  <span>{completedInvoice.customerAddress ? `Address : ${completedInvoice.customerAddress}` : ''}</span>
                  <span className="font-mono">{completedInvoice.customerGstNumber ? `GSTIN : ${completedInvoice.customerGstNumber}` : ''}</span>
                </div>
              )}

              <div className="flex justify-between items-center text-[10px] text-gray-500 pb-2 border-b border-gray-200">
                <span>Invoice No : {completedInvoice.invoiceNumber}</span>
                <span>
                  Date :{' '}
                  {new Date(completedInvoice.invoicedAt).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b-2 border-primary/30 text-gray-800 uppercase font-bold text-[10px]">
                    <th className="py-2 px-1 w-10 text-center">S.No</th>
                    <th className="py-2 px-2">Description</th>
                    <th className="py-2 px-2 text-right w-20">Price</th>
                    <th className="py-2 px-2 text-right w-20">CGST (2.5%)</th>
                    <th className="py-2 px-2 text-right w-20">SGST (2.5%)</th>
                    <th className="py-2 px-2 text-right w-24">Total Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {completedInvoice.lines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-1 text-center text-gray-500">{idx + 1}</td>
                      <td className="py-2.5 px-2 font-semibold text-gray-900">
                        <div>
                          {l.productName} {l.quantity > 1 ? `(Qty: ${l.quantity})` : ''}
                        </div>
                        {Number(l.discountAmount || 0) > 0 && (
                          <div className="text-[10px] font-normal text-emerald-700">
                            Normal ₹{Number(l.originalPrice || l.sellingPrice).toFixed(2)} → ₹{l.sellingPrice} (Saved ₹{Number(l.discountAmount).toFixed(2)})
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right text-gray-700">₹{Number(l.taxableAmount || l.sellingPrice).toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right text-gray-700">₹{Number(l.cgst || 0).toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right text-gray-700">₹{Number(l.sgst || 0).toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right font-bold text-gray-900">₹{Number(l.lineTotal).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="pt-3 border-t-2 border-primary/30 space-y-2">
                <div className="flex justify-between items-center">
                  <div className="text-[11px] text-gray-600">
                    {Number(completedInvoice.totalDiscount || 0) > 0 && (
                      <div className="text-emerald-700 font-semibold">
                        Normal Total: ₹{Number(completedInvoice.subtotalOriginal || 0).toFixed(2)}
                        {Number(completedInvoice.billDiscountAmount || 0) > 0 && (
                          <> · Bill Discount: -₹{Number(completedInvoice.billDiscountAmount).toFixed(2)}</>
                        )}
                        {' '}· Total Discount: -₹{Number(completedInvoice.totalDiscount).toFixed(2)}
                      </div>
                    )}
                    <div>Taxable Value: ₹{completedInvoice.subtotalTaxable}</div>
                    <div>
                      Total Tax (CGST+SGST): ₹
                      {new Decimal(completedInvoice.totalCgst || '0').plus(completedInvoice.totalSgst || '0').toFixed(2)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold text-gray-500">GRAND TOTAL:</div>
                    <div className="text-xl font-extrabold text-primary">₹{completedInvoice.grandTotal}</div>
                  </div>
                </div>

                <div className="p-2.5 bg-primary-light rounded-xl text-[11px] font-bold text-primary border border-primary/10">
                  Amount in Words: {numberToIndianWords(completedInvoice.grandTotal)}
                </div>
              </div>

              <div className="pt-3 border-t border-gray-200 text-center">
                <div className="text-xs font-bold text-primary">
                  “Thank you for buying the goods here. Visit again.”
                </div>
              </div>
            </div>

            <div className="space-y-2 no-print pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={whatsappAdminUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition"
                >
                  <Send size={15} />
                  <span>Send PDF &amp; Bill to Admin WA</span>
                </a>

                <a
                  href={whatsappCustomerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition"
                >
                  <Share2 size={15} />
                  <span>Send PDF &amp; Bill to Customer WA</span>
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  onClick={() => window.print()}
                  className="py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition"
                >
                  <Printer size={15} />
                  <span>Print Receipt</span>
                </button>

                <button
                  onClick={handleDownloadPdf}
                  className="py-2.5 bg-primary hover:bg-primary-dark text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-md transition"
                >
                  <Download size={15} />
                  <span>Download A4 PDF</span>
                </button>

                <button
                  onClick={handleStartNewBill}
                  className="py-2.5 bg-gray-800 hover:bg-gray-900 text-white rounded-xl font-bold text-xs transition"
                >
                  Start New Bill
                </button>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  disabled={deletingCompleted}
                  onClick={handleDeleteAndEditCompleted}
                  className="w-full py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <Trash2 size={14} />
                  <span>
                    {deletingCompleted
                      ? 'Deleting Bill & Restoring Stock...'
                      : 'Delete This Bill & Edit / Add Items (Restores Stock)'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
