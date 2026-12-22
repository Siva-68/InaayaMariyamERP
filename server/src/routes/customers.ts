import { Router } from 'express';
import {
  searchCustomers,
  lookupCustomer,
  listCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  upsertCustomerDiscount,
  removeCustomerDiscount,
  getCustomerDiscountHistory,
  getCustomerInvoices,
  createCustomerSchema,
  updateCustomerSchema,
  upsertCustomerDiscountSchema,
} from '../controllers/customerController';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const router = Router();

router.use(requireAuth);

// Smart autocomplete & lookup (available to all authenticated billing/admin users)
router.get('/search', searchCustomers);
router.get('/lookup', lookupCustomer);
router.get('/', listCustomers);
router.get('/:id', getCustomerById);
router.get('/:id/discount-history', getCustomerDiscountHistory);
router.get('/:id/invoices', getCustomerInvoices);

// Create & edit customer info (admin & billing_operator)
router.post('/', requireRole('admin', 'billing_operator'), validateBody(createCustomerSchema), createCustomer);
router.patch('/:id', requireRole('admin', 'billing_operator'), validateBody(updateCustomerSchema), updateCustomer);

// Customer-specific discount management (strictly admin only)
router.put(
  '/:id/discounts',
  requireRole('admin'),
  validateBody(upsertCustomerDiscountSchema),
  upsertCustomerDiscount
);
router.delete('/:id/discounts/:productId', requireRole('admin'), removeCustomerDiscount);

export default router;
