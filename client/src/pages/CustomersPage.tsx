import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Users,
  Search,
  Plus,
  Pencil,
  Tag,
  History,
  Receipt,
  Phone,
  MapPin,
  FileText,
  X,
  Trash2,
  Download,
  CheckCircle2,
  AlertCircle,
  Package,
  Store,
  User as UserIcon,
} from 'lucide-react';
import { customerService } from '../services/customerService';
import { productService } from '../services/productService';
import { invoiceService } from '../services/invoiceService';
import { useAuth } from '../contexts/AuthContext';
import {
  INDIAN_MOBILE_REGEX,
  GSTIN_REGEX,
  isPacketProduct,
  computeDiscountPreview,
  formatDiscountLabel,
} from '../utils/discount';
import type {
  Customer,
  CustomerType,
  CustomerDiscountHistoryEntry,
  SavedDiscountType,
} from '../types/customer';
import type { Product } from '../types/product';
import type { Invoice } from '../types/invoice';

export default function CustomersPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('');

  const [showAddModal, setShowAddModal] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [detailCustomerId, setDetailCustomerId] = useState<string | null>(null);
  const [detailInitialTab, setDetailInitialTab] = useState<'discounts' | 'invoices' | 'history'>('discounts');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const fetchCustomers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await customerService.listCustomers({
        search: debouncedSearch || undefined,
        customerType: typeFilter || undefined,
        limit: 100,
      });
      setCustomers(data.customers);
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, typeFilter]);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  useEffect(() => {
    productService
      .listProducts({ limit: 100, isActive: true })
      .then((data) => setProducts(data.products))
      .catch(() => {});
  }, []);

  const summary = useMemo(() => {
    const total = customers.length;
    const retailers = customers.filter((c) => c.customerType === 'Retailer').length;
    const savedDiscounts = customers.reduce((acc, c) => acc + (c.defaultDiscounts?.length || 0), 0);
    return { total, retailers, savedDiscounts };
  }, [customers]);

  const openDetails = (id: string, tab: 'discounts' | 'invoices' | 'history') => {
    setDetailInitialTab(tab);
    setDetailCustomerId(id);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Users className="text-primary" size={28} />
          <div>
            <h2 className="text-xl font-bold text-gray-900 tracking-tight">Customers &amp; Discount Rates</h2>
            <p className="text-xs text-gray-500">
              Manage shop profiles, GSTIN details, billing history, and packet-only customer discounts
            </p>
          </div>
        </div>

        <button
          onClick={() => setShowAddModal(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary-dark text-white rounded-xl text-sm font-semibold shadow-sm transition min-h-touch"
        >
          <Plus size={18} />
          <span>Add Customer</span>
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-primary-light shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-light text-primary flex items-center justify-center">
            <Users size={20} />
          </div>
          <div>
            <div className="text-xs text-gray-500 font-medium">Total Customers</div>
            <div className="text-xl font-extrabold text-gray-900">{summary.total}</div>
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-primary-light shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <Store size={20} />
          </div>
          <div>
            <div className="text-xs text-gray-500 font-medium">Retailers / Shops</div>
            <div className="text-xl font-extrabold text-gray-900">{summary.retailers}</div>
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl border border-primary-light shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Tag size={20} />
          </div>
          <div>
            <div className="text-xs text-gray-500 font-medium">Active Packet Discounts</div>
            <div className="text-xl font-extrabold text-gray-900">{summary.savedDiscounts}</div>
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white p-4 rounded-xl border border-primary-light shadow-sm flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input
            type="text"
            placeholder="Search by customer name, mobile number, address, or GSTIN..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
          />
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-700 focus:outline-none focus:border-primary"
        >
          <option value="">All Types</option>
          <option value="Retailer">Retailer</option>
          <option value="Individual">Individual</option>
          <option value="Other">Other</option>
        </select>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-center justify-between">
          <span>{error}</span>
          <button onClick={fetchCustomers} className="underline text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center text-gray-400 gap-3">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          <p className="text-sm">Loading customers...</p>
        </div>
      ) : customers.length === 0 ? (
        <div className="bg-white rounded-xl border border-primary-light p-12 text-center">
          <Users className="mx-auto text-gray-300 mb-3" size={48} />
          <h3 className="text-base font-semibold text-gray-700">No Customers Found</h3>
          <p className="text-xs text-gray-500 mt-1">
            {search || typeFilter ? 'Try clearing your filters.' : 'Add your first customer or create a bill to populate this list.'}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-primary-light shadow-sm overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-primary-light/40 border-b border-primary-light text-xs font-semibold text-gray-700 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Customer / Shop</th>
                  <th className="py-3 px-4">Mobile &amp; Address</th>
                  <th className="py-3 px-4">GSTIN</th>
                  <th className="py-3 px-4 text-center">Type</th>
                  <th className="py-3 px-4 text-center">Saved Discounts</th>
                  <th className="py-3 px-4 text-right">Total Spend</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {customers.map((c) => (
                  <tr key={c._id} className="hover:bg-gray-50/60 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-gray-900">{c.name}</div>
                      <div className="text-xs text-gray-400">{c.totalInvoicesCount || 0} invoices</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-mono font-semibold text-gray-800">+91 {c.mobile}</div>
                      {c.address && (
                        <div className="text-xs text-gray-500 truncate max-w-[220px]">{c.address}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono text-gray-700">
                      {c.gstNumber ? (
                        <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded border border-emerald-200 font-semibold">
                          {c.gstNumber}
                        </span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${
                          c.customerType === 'Retailer'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {c.customerType === 'Retailer' ? <Store size={12} /> : <UserIcon size={12} />}
                        {c.customerType || 'Individual'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <button
                        onClick={() => openDetails(c._id, 'discounts')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition ${
                          c.defaultDiscounts?.length
                            ? 'bg-primary-light text-primary hover:bg-primary/20'
                            : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                        }`}
                      >
                        <Tag size={12} />
                        {c.defaultDiscounts?.length || 0} packet rules
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-gray-900">
                      ₹{parseFloat(c.totalPurchaseAmount || '0').toFixed(2)}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => openDetails(c._id, 'discounts')}
                          title="Manage Packet Discounts"
                          className="p-1.5 text-primary hover:bg-primary-light rounded-lg transition"
                        >
                          <Tag size={16} />
                        </button>
                        <button
                          onClick={() => openDetails(c._id, 'invoices')}
                          title="Billing History"
                          className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-lg transition"
                        >
                          <Receipt size={16} />
                        </button>
                        <button
                          onClick={() => openDetails(c._id, 'history')}
                          title="Discount History"
                          className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-lg transition"
                        >
                          <History size={16} />
                        </button>
                        <button
                          onClick={() => setEditTarget(c)}
                          title="Edit Customer Details"
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                        >
                          <Pencil size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="lg:hidden divide-y divide-gray-100">
            {customers.map((c) => (
              <div key={c._id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm text-gray-900">{c.name}</div>
                    <div className="text-xs font-mono text-gray-600">+91 {c.mobile}</div>
                    {c.address && <div className="text-xs text-gray-500 mt-0.5">{c.address}</div>}
                  </div>
                  <span className="text-xs font-bold text-primary bg-primary-light px-2 py-0.5 rounded-full">
                    {c.customerType || 'Individual'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-gray-600">
                  <span>{c.totalInvoicesCount || 0} bills · ₹{parseFloat(c.totalPurchaseAmount || '0').toFixed(2)}</span>
                  {c.gstNumber && <span className="font-mono text-emerald-700 font-semibold">GST: {c.gstNumber}</span>}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-gray-50">
                  <button
                    onClick={() => openDetails(c._id, 'discounts')}
                    className="flex-1 py-2 bg-primary-light text-primary text-xs font-semibold rounded-lg flex items-center justify-center gap-1 min-h-touch"
                  >
                    <Tag size={14} />
                    Discounts ({c.defaultDiscounts?.length || 0})
                  </button>
                  <button
                    onClick={() => openDetails(c._id, 'invoices')}
                    className="flex-1 py-2 bg-gray-100 text-gray-700 text-xs font-semibold rounded-lg flex items-center justify-center gap-1 min-h-touch"
                  >
                    <Receipt size={14} />
                    Bills
                  </button>
                  <button
                    onClick={() => setEditTarget(c)}
                    className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg min-h-touch"
                    title="Edit"
                  >
                    <Pencil size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {(showAddModal || editTarget) && (
        <CustomerFormModal
          customer={editTarget}
          onClose={() => {
            setShowAddModal(false);
            setEditTarget(null);
          }}
          onSuccess={() => {
            setShowAddModal(false);
            setEditTarget(null);
            fetchCustomers();
          }}
        />
      )}

      {/* Customer Details & Discounts Modal */}
      {detailCustomerId && (
        <CustomerDetailsModal
          customerId={detailCustomerId}
          initialTab={detailInitialTab}
          products={products}
          isAdmin={isAdmin}
          onClose={() => setDetailCustomerId(null)}
          onCustomerUpdated={fetchCustomers}
        />
      )}
    </div>
  );
}

// ── Add / Edit Customer Form Modal ───────────────────────────────

function CustomerFormModal({
  customer,
  onClose,
  onSuccess,
}: {
  customer: Customer | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [name, setName] = useState(customer?.name || '');
  const [mobile, setMobile] = useState(customer?.mobile || '');
  const [address, setAddress] = useState(customer?.address || '');
  const [gstNumber, setGstNumber] = useState(customer?.gstNumber || '');
  const [customerType, setCustomerType] = useState<CustomerType>(customer?.customerType || 'Retailer');
  const [notes, setNotes] = useState(customer?.notes || '');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);

    const cleanedMobile = mobile.replace(/\D/g, '');
    if (!INDIAN_MOBILE_REGEX.test(cleanedMobile)) {
      setErr('Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.');
      return;
    }

    const cleanedGst = gstNumber.trim().toUpperCase();
    if (cleanedGst && !GSTIN_REGEX.test(cleanedGst)) {
      setErr('Invalid GSTIN format. Leave blank if not applicable (example: 33BEWPA6233E1ZO).');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        mobile: cleanedMobile,
        address: address.trim(),
        gstNumber: cleanedGst,
        customerType,
        notes: notes.trim(),
      };
      if (customer) {
        await customerService.updateCustomer(customer._id, payload);
      } else {
        await customerService.createCustomer(payload);
      }
      onSuccess();
    } catch (error: unknown) {
      setErr((error as Error).message || 'Failed to save customer');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-gray-100">
          <h3 className="font-bold text-base text-gray-900">
            {customer ? 'Edit Customer Details' : 'Add New Customer'}
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg text-gray-400 hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        {err && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" />
            <span>{err}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Customer / Shop Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary"
              placeholder="e.g. ABC Stores"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Mobile Number <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                <input
                  type="tel"
                  required
                  maxLength={10}
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary font-mono"
                  placeholder="9876543210"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Customer Type</label>
              <select
                value={customerType}
                onChange={(e) => setCustomerType(e.target.value as CustomerType)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary bg-white"
              >
                <option value="Retailer">Retailer / Shop</option>
                <option value="Individual">Individual</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Address <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <div className="relative">
              <MapPin className="absolute left-3 top-2.5 text-gray-400" size={14} />
              <textarea
                rows={2}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary text-sm"
                placeholder="Shop address, city..."
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              GST Number (GSTIN) <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <div className="relative">
              <FileText className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
              <input
                type="text"
                maxLength={15}
                value={gstNumber}
                onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
                className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary font-mono uppercase"
                placeholder="Leave blank if none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-primary text-xs"
              placeholder="e.g. Wholesale buyer, pays every Friday"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-gray-200 rounded-xl text-xs font-semibold text-gray-600 hover:bg-gray-50 min-h-touch"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-primary hover:bg-primary-dark text-white rounded-xl text-xs font-semibold min-h-touch shadow-sm transition"
            >
              {submitting ? 'Saving...' : customer ? 'Save Changes' : 'Create Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Customer Details, Discounts & History Modal ──────────────────

function CustomerDetailsModal({
  customerId,
  initialTab,
  products,
  isAdmin,
  onClose,
  onCustomerUpdated,
}: {
  customerId: string;
  initialTab: 'discounts' | 'invoices' | 'history';
  products: Product[];
  isAdmin: boolean;
  onClose: () => void;
  onCustomerUpdated: () => void;
}) {
  const [tab, setTab] = useState<'discounts' | 'invoices' | 'history'>(initialTab);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [history, setHistory] = useState<CustomerDiscountHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Discount configuration form (Packet products ONLY)
  const packetProducts = useMemo(() => products.filter((p) => isPacketProduct(p)), [products]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [discountType, setDiscountType] = useState<SavedDiscountType>('fixed_price');
  const [discountValue, setDiscountValue] = useState('');
  const [reason, setReason] = useState('');
  const [savingDiscount, setSavingDiscount] = useState(false);
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(null);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    try {
      const data = await customerService.getCustomerDetails(customerId);
      setCustomer(data.customer);
      setInvoices(data.invoices);
      setHistory(data.discountHistory);
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: (err as Error).message || 'Failed to load customer details' });
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  const selectedProduct = useMemo(
    () => packetProducts.find((p) => p._id === selectedProductId) || null,
    [packetProducts, selectedProductId]
  );

  const preview = useMemo(() => {
    if (!selectedProduct) return null;
    return computeDiscountPreview(selectedProduct.sellingPrice, 1, discountType, discountValue);
  }, [selectedProduct, discountType, discountValue]);

  const handleSaveDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductId || !discountValue) return;
    if (preview && !preview.valid) {
      setFeedback({ type: 'err', text: preview.error || 'Invalid discount value' });
      return;
    }

    setSavingDiscount(true);
    setFeedback(null);
    try {
      await customerService.upsertDiscount(customerId, {
        productId: selectedProductId,
        discountType,
        discountValue,
        reason: reason.trim() || undefined,
      });
      setSelectedProductId('');
      setDiscountValue('');
      setReason('');
      setFeedback({ type: 'ok', text: 'Customer discount saved! It will auto-apply on future bills.' });
      await loadDetails();
      onCustomerUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: (err as Error).message || 'Failed to save discount' });
    } finally {
      setSavingDiscount(false);
    }
  };

  const handleRemoveDiscount = async (productId: string, productName: string) => {
    setFeedback(null);
    try {
      await customerService.removeDiscount(customerId, productId);
      setFeedback({ type: 'ok', text: `Removed saved discount for ${productName}.` });
      await loadDetails();
      onCustomerUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: (err as Error).message || 'Failed to remove discount' });
    }
  };

  const handleQuickEditDiscount = (productId: string, type: SavedDiscountType, value: string) => {
    setSelectedProductId(productId);
    setDiscountType(type);
    setDiscountValue(value);
  };

  const handleDeleteCustomerInvoice = async (inv: Invoice) => {
    const confirmed = window.confirm(
      `Delete bill ${inv.invoiceNumber} (₹${Number(inv.grandTotal).toFixed(2)})?\n\nThis will permanently delete the bill, restore product stock to the database, remove payment records, and update this customer's billing totals.`
    );
    if (!confirmed) return;

    setDeletingInvoiceId(inv._id);
    setFeedback(null);
    try {
      const res = await invoiceService.deleteInvoice(inv._id, 'Deleted from customer billing history');
      setFeedback({ type: 'ok', text: res.message || `Deleted bill ${inv.invoiceNumber} and restored stock.` });
      await loadDetails();
      onCustomerUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: (err as Error).message || 'Failed to delete bill' });
    } finally {
      setDeletingInvoiceId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="p-5 border-b border-gray-100 flex items-start justify-between gap-3 bg-primary-light/30">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-lg font-bold text-gray-900">{customer?.name || 'Customer Details'}</h3>
              {customer?.customerType && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white border border-primary/20 text-primary">
                  {customer.customerType}
                </span>
              )}
            </div>
            {customer && (
              <div className="text-xs text-gray-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                <span className="font-mono font-semibold">+91 {customer.mobile}</span>
                {customer.address && <span>{customer.address}</span>}
                {customer.gstNumber && <span className="font-mono text-emerald-700 font-semibold">GST: {customer.gstNumber}</span>}
              </div>
            )}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-500 hover:bg-white">
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100 px-4 bg-white">
          <button
            onClick={() => setTab('discounts')}
            className={`px-4 py-3 text-xs font-bold border-b-2 flex items-center gap-1.5 transition ${
              tab === 'discounts'
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <Tag size={14} />
            Configured Discounts ({customer?.defaultDiscounts?.length || 0})
          </button>
          <button
            onClick={() => setTab('invoices')}
            className={`px-4 py-3 text-xs font-bold border-b-2 flex items-center gap-1.5 transition ${
              tab === 'invoices'
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <Receipt size={14} />
            Billing History ({invoices.length})
          </button>
          <button
            onClick={() => setTab('history')}
            className={`px-4 py-3 text-xs font-bold border-b-2 flex items-center gap-1.5 transition ${
              tab === 'history'
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            <History size={14} />
            Discount History ({history.length})
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {feedback.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{feedback.text}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-gray-400 text-sm">Loading...</div>
          ) : tab === 'discounts' ? (
            <div className="space-y-5">
              {/* Info Note */}
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                <Package size={16} className="shrink-0 text-amber-700" />
                <span>
                  <strong>Packet-Only Rule:</strong> Customer-specific discounts apply strictly to{' '}
                  <strong>Packet</strong> items. Jar products always bill at their normal selling price.
                  Updating a discount never alters past invoices.
                </span>
              </div>

              {/* Add / Update Discount Form (Admin only) */}
              {isAdmin && (
                <form
                  onSubmit={handleSaveDiscount}
                  className="p-4 bg-gray-50 border border-gray-200 rounded-xl space-y-3"
                >
                  <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                    Add / Update Packet Product Discount
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Packet Product *
                      </label>
                      <select
                        required
                        value={selectedProductId}
                        onChange={(e) => {
                          setSelectedProductId(e.target.value);
                          setDiscountValue('');
                        }}
                        className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs focus:outline-none focus:border-primary"
                      >
                        <option value="">Select packet item...</option>
                        {packetProducts.map((p) => (
                          <option key={p._id} value={p._id}>
                            {p.name} (₹{parseFloat(p.sellingPrice).toFixed(2)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Discount Method *
                      </label>
                      <select
                        value={discountType}
                        onChange={(e) => setDiscountType(e.target.value as SavedDiscountType)}
                        className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs focus:outline-none focus:border-primary"
                      >
                        <option value="fixed_price">Option A: Special Price (₹)</option>
                        <option value="percentage">Option B: Percentage (%)</option>
                        <option value="fixed_amount">Option C: Fixed Amount Off (₹)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        {discountType === 'fixed_price'
                          ? 'New Selling Price (₹) *'
                          : discountType === 'percentage'
                          ? 'Discount (%) *'
                          : 'Discount Off (₹) *'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        min="0"
                        value={discountValue}
                        onChange={(e) => setDiscountValue(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs focus:outline-none focus:border-primary font-semibold"
                        placeholder={
                          discountType === 'fixed_price'
                            ? 'e.g. 35.00'
                            : discountType === 'percentage'
                            ? 'e.g. 5'
                            : 'e.g. 2.50'
                        }
                      />
                    </div>
                  </div>

                  {selectedProduct && preview && (
                    <div
                      className={`p-2.5 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2 ${
                        preview.valid
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border border-red-200 text-red-700'
                      }`}
                    >
                      {preview.valid ? (
                        <>
                          <span>
                            Normal: <strong>₹{preview.normalUnitPrice}</strong> → Final Price:{' '}
                            <strong className="text-primary">₹{preview.finalUnitPrice}</strong>
                          </span>
                          <span className="font-bold">Saving ₹{preview.discountPerUnit} / packet</span>
                        </>
                      ) : (
                        <span>{preview.error}</span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="flex-1 px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs focus:outline-none focus:border-primary"
                      placeholder="Optional note (e.g. Bulk regular buyer rate)"
                    />
                    <button
                      type="submit"
                      disabled={savingDiscount || (preview !== null && !preview.valid)}
                      className="px-4 py-2 bg-primary hover:bg-primary-dark text-white rounded-xl text-xs font-bold transition disabled:opacity-50 min-h-touch"
                    >
                      {savingDiscount ? 'Saving...' : 'Save Discount'}
                    </button>
                  </div>
                </form>
              )}

              {/* Saved Discounts Table */}
              {!customer?.defaultDiscounts?.length ? (
                <div className="py-8 text-center text-gray-400 text-xs">
                  No saved discounts configured yet. This customer will be billed at normal product prices.
                </div>
              ) : (
                <div className="overflow-x-auto border border-gray-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold uppercase">
                      <tr>
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3 text-right">Normal Price</th>
                        <th className="py-2.5 px-3 text-center">Rule</th>
                        <th className="py-2.5 px-3 text-right">Final Price</th>
                        {isAdmin && <th className="py-2.5 px-3 text-center">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {customer.defaultDiscounts.map((d) => (
                        <tr key={d.productId} className="hover:bg-gray-50">
                          <td className="py-2.5 px-3 font-semibold text-gray-900">{d.productName}</td>
                          <td className="py-2.5 px-3 text-right text-gray-500 line-through">
                            ₹{Number(d.originalSellingPrice).toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className="px-2 py-0.5 bg-primary-light text-primary rounded-full font-semibold">
                              {formatDiscountLabel(d.discountType, d.discountValue)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700">
                            ₹{d.finalSellingPrice}
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  onClick={() => handleQuickEditDiscount(d.productId, d.discountType, d.discountValue)}
                                  className="p-1 text-blue-600 hover:bg-blue-50 rounded"
                                  title="Edit"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  onClick={() => handleRemoveDiscount(d.productId, d.productName)}
                                  className="p-1 text-red-600 hover:bg-red-50 rounded"
                                  title="Remove"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : tab === 'invoices' ? (
            invoices.length === 0 ? (
              <div className="py-10 text-center text-gray-400 text-xs">No invoices found for this customer.</div>
            ) : (
              <div className="space-y-2.5">
                {invoices.map((inv) => (
                  <div
                    key={inv._id}
                    className="p-3.5 border border-gray-200 rounded-xl flex items-center justify-between gap-3 hover:bg-gray-50"
                  >
                    <div>
                      <div className="font-mono font-bold text-xs text-gray-900">{inv.invoiceNumber}</div>
                      <div className="text-[11px] text-gray-500">
                        {new Date(inv.invoicedAt).toLocaleDateString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}{' '}
                        · {inv.lines.length} items
                        {Number(inv.totalDiscount || 0) > 0 && (
                          <span className="ml-2 text-emerald-700 font-semibold">
                            Saved ₹{Number(inv.totalDiscount).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="font-extrabold text-sm text-primary">
                          ₹{Number(inv.grandTotal).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          {Number(inv.outstandingAmount) > 0 ? `Due ₹${inv.outstandingAmount}` : 'Paid'}
                        </div>
                      </div>
                      <button
                        onClick={() => window.open(`/api/invoices/${inv._id}/pdf`, '_blank')}
                        className="p-2 text-primary hover:bg-primary-light rounded-lg"
                        title="Download PDF"
                      >
                        <Download size={16} />
                      </button>
                      {isAdmin && (
                        <button
                          onClick={() => handleDeleteCustomerInvoice(inv)}
                          disabled={deletingInvoiceId === inv._id}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50"
                          title="Delete Bill & Restore Stock"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : history.length === 0 ? (
            <div className="py-10 text-center text-gray-400 text-xs">No discount changes recorded yet.</div>
          ) : (
            <div className="space-y-2.5">
              {history.map((h) => (
                <div key={h._id} className="p-3 border border-gray-200 rounded-xl text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-gray-900">
                      {h.productName}{' '}
                      <span
                        className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold ${
                          h.action === 'created'
                            ? 'bg-emerald-50 text-emerald-700'
                            : h.action === 'updated'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {h.action}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-400">
                      {new Date(h.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="text-gray-600">
                    Normal: ₹{Number(h.originalSellingPrice).toFixed(2)} →{' '}
                    <strong>₹{h.finalSellingPrice}</strong> ({formatDiscountLabel(h.discountType, h.discountValue)})
                  </div>
                  {h.reason && <div className="text-[11px] text-gray-500 italic">{h.reason}</div>}
                  {h.changedBy && (
                    <div className="text-[10px] text-gray-400">By: {h.changedBy.name}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
