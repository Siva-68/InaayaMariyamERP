import { api } from './api';
import type { ApiResponse } from '../types/auth';
import type {
  Customer,
  CustomerType,
  CustomerDiscountHistoryEntry,
  SavedDiscountType,
} from '../types/customer';
import type { Invoice } from '../types/invoice';

export interface CustomerPayload {
  name: string;
  mobile: string;
  email?: string | null;
  address?: string | null;
  gstNumber?: string | null;
  customerType?: CustomerType;
  notes?: string | null;
}

export interface UpsertDiscountPayload {
  productId: string;
  discountType: SavedDiscountType;
  discountValue: string | number;
  reason?: string;
}

export const customerService = {
  async searchCustomers(query: string): Promise<Customer[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const res = await api.get<ApiResponse<{ customers: Customer[] }>>(
      `/customers/search?q=${encodeURIComponent(q)}`
    );
    if (!res.data.success || !res.data.data) {
      return [];
    }
    return res.data.data.customers;
  },

  async lookupByMobile(mobile: string): Promise<Customer | null> {
    const res = await api.get<ApiResponse<{ customer: Customer | null }>>(
      `/customers/lookup?mobile=${encodeURIComponent(mobile)}`
    );
    return res.data.data?.customer || null;
  },

  async listCustomers(params: { search?: string; customerType?: string; page?: number; limit?: number } = {}): Promise<{
    customers: Customer[];
    pagination: { page: number; limit: number; total: number; pages: number };
  }> {
    const qs = new URLSearchParams();
    if (params.search) qs.append('search', params.search);
    if (params.customerType) qs.append('customerType', params.customerType);
    if (params.page) qs.append('page', String(params.page));
    if (params.limit) qs.append('limit', String(params.limit));

    const res = await api.get<
      ApiResponse<{
        customers: Customer[];
        pagination: { page: number; limit: number; total: number; pages: number };
      }>
    >(`/customers?${qs.toString()}`);

    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to load customers');
    }
    return res.data.data;
  },

  async getCustomerDetails(id: string): Promise<{
    customer: Customer;
    invoices: Invoice[];
    discountHistory: CustomerDiscountHistoryEntry[];
  }> {
    const res = await api.get<
      ApiResponse<{
        customer: Customer;
        invoices: Invoice[];
        discountHistory: CustomerDiscountHistoryEntry[];
      }>
    >(`/customers/${id}`);
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to load customer details');
    }
    return res.data.data;
  },

  async createCustomer(payload: CustomerPayload): Promise<Customer> {
    const res = await api.post<ApiResponse<{ customer: Customer }>>('/customers', payload);
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to create customer');
    }
    return res.data.data.customer;
  },

  async updateCustomer(id: string, payload: Partial<CustomerPayload>): Promise<Customer> {
    const res = await api.patch<ApiResponse<{ customer: Customer }>>(`/customers/${id}`, payload);
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to update customer');
    }
    return res.data.data.customer;
  },

  async upsertDiscount(customerId: string, payload: UpsertDiscountPayload): Promise<Customer> {
    const res = await api.put<ApiResponse<{ customer: Customer }>>(
      `/customers/${customerId}/discounts`,
      payload
    );
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to save customer discount');
    }
    return res.data.data.customer;
  },

  async removeDiscount(customerId: string, productId: string): Promise<Customer> {
    const res = await api.delete<ApiResponse<{ customer: Customer }>>(
      `/customers/${customerId}/discounts/${productId}`
    );
    if (!res.data.success || !res.data.data) {
      throw new Error(res.data.error?.message || 'Failed to remove discount');
    }
    return res.data.data.customer;
  },
};
