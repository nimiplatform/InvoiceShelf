import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  Mail,
  MapPin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createId,
  formatAddressLines,
  formatMoney,
  getInvoiceBalanceDue,
  getInvoiceTotals,
  SUPPORTED_CURRENCIES,
} from '@/lib/calculations';
import type { Customer, InvoiceShelfWorkspace } from '@/lib/types';

interface CustomersViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly onSaveCustomer: (customer: Customer) => void;
  readonly onDeleteCustomer: (customerId: string) => void;
}

function emptyCustomer(defaultCurrency: string): Customer {
  return {
    id: '',
    name: '',
    companyName: '',
    contactName: '',
    email: '',
    phone: '',
    billingAddress: {
      street: '',
      city: '',
      state: '',
      postalCode: '',
      country: '',
    },
    currency: defaultCurrency || 'USD',
    taxId: '',
    notes: '',
    createdAt: '',
  };
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  workspace,
  onSaveCustomer,
  onDeleteCustomer,
}) => {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<Customer>(() =>
    emptyCustomer(workspace.company.defaultCurrency),
  );

  const statsByCustomer = useMemo(() => {
    const map = new Map<
      string,
      { billed: number; due: number; count: number; currency: string }
    >();
    for (const cust of workspace.customers) {
      map.set(cust.id, { billed: 0, due: 0, count: 0, currency: cust.currency });
    }
    for (const inv of workspace.invoices) {
      const entry = map.get(inv.customerId);
      if (!entry) continue;
      entry.count += 1;
      if (inv.status !== 'draft') {
        entry.billed += getInvoiceTotals(inv).grandTotal;
        entry.due += getInvoiceBalanceDue(inv);
      }
    }
    return map;
  }, [workspace.customers, workspace.invoices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return workspace.customers;
    return workspace.customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.taxId.toLowerCase().includes(q),
    );
  }, [workspace.customers, search]);

  const openNew = () => {
    setForm(emptyCustomer(workspace.company.defaultCurrency));
    setModalOpen(true);
  };

  const openEdit = (customer: Customer) => {
    setForm({
      ...customer,
      billingAddress: { ...customer.billingAddress },
    });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const saved: Customer = {
      ...form,
      id: form.id || createId('cust'),
      name: form.name.trim(),
      companyName: form.companyName.trim() || form.name.trim(),
      contactName: form.contactName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      taxId: form.taxId.trim(),
      notes: form.notes.trim(),
      createdAt: form.createdAt || new Date().toISOString(),
    };
    onSaveCustomer(saved);
    setModalOpen(false);
  };

  return (
    <div className="space-y-5" data-testid="invoiceshelf-customers-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Customers
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Manage client billing addresses, tax/VAT IDs, default currencies, and balances
          </p>
        </div>

        <button
          type="button"
          data-testid="invoiceshelf-new-customer-btn"
          onClick={openNew}
          className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
        >
          <Plus className="h-4 w-4" />
          <span>New Customer</span>
        </button>
      </div>

      <div className="is-card flex items-center justify-between gap-3 p-3.5">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--color-muted)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customers, emails, or tax IDs..."
            className="is-input w-full rounded-xl py-1.5 pr-3 pl-8 text-xs"
          />
        </div>
        <div className="text-xs font-semibold" style={{ color: 'var(--color-muted)' }}>
          {filtered.length} {filtered.length === 1 ? 'client' : 'clients'}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((cust) => {
          const stats = statsByCustomer.get(cust.id);
          const addrLines = formatAddressLines(cust.billingAddress);
          return (
            <div
              key={cust.id}
              data-testid="invoiceshelf-customer-card"
              className="is-card flex flex-col justify-between gap-4 p-5"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2
                      className="text-base font-extrabold"
                      style={{ color: 'var(--color-heading)' }}
                    >
                      {cust.name}
                    </h2>
                    {cust.contactName && (
                      <div className="text-xs" style={{ color: 'var(--color-muted)' }}>
                        Contact: {cust.contactName}
                      </div>
                    )}
                  </div>
                  <span
                    className="rounded-lg px-2 py-0.5 text-[11px] font-extrabold"
                    style={{
                      backgroundColor: 'var(--color-primary-50)',
                      color: 'var(--color-primary-600)',
                    }}
                  >
                    {cust.currency}
                  </span>
                </div>

                <div className="space-y-1 text-xs" style={{ color: 'var(--color-muted)' }}>
                  {cust.email && (
                    <div className="flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{cust.email}</span>
                    </div>
                  )}
                  {addrLines.length > 0 && (
                    <div className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{addrLines.join(', ')}</span>
                    </div>
                  )}
                  {cust.taxId && (
                    <div className="flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Tax ID: {cust.taxId}</span>
                    </div>
                  )}
                </div>
              </div>

              <div
                className="flex items-center justify-between border-t pt-3"
                style={{ borderColor: 'var(--color-line-light)' }}
              >
                <div className="tabular-nums text-xs">
                  <div style={{ color: 'var(--color-muted)' }}>
                    Billed:{' '}
                    <span className="font-bold" style={{ color: 'var(--color-heading)' }}>
                      {formatMoney(stats?.billed ?? 0, cust.currency)}
                    </span>
                  </div>
                  {(stats?.due ?? 0) > 0 && (
                    <div style={{ color: 'var(--color-status-red)' }} className="font-bold">
                      Due: {formatMoney(stats?.due ?? 0, cust.currency)}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEdit(cust)}
                    title="Edit customer"
                    className="is-btn-secondary rounded-lg p-1.5"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCustomer(cust.id)}
                    title="Delete customer"
                    className="is-btn-secondary rounded-lg p-1.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Customer CRUD Modal */}
      {modalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          data-testid="invoiceshelf-customer-modal"
        >
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{
              backgroundColor: 'var(--color-surface)',
              borderColor: 'var(--color-line-default)',
            }}
          >
            <div
              className="flex items-center justify-between px-5 py-4"
              style={{ borderBottom: '1px solid var(--color-line-light)' }}
            >
              <h2 className="text-base font-extrabold" style={{ color: 'var(--color-heading)' }}>
                {form.id ? 'Edit Customer' : 'New Customer'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1"
                style={{ color: 'var(--color-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-name">
                    Display Name *
                  </label>
                  <input
                    id="cust-name"
                    data-testid="invoiceshelf-customer-name-input"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-company">
                    Legal Company Name
                  </label>
                  <input
                    id="cust-company"
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-contact">
                    Contact Name
                  </label>
                  <input
                    id="cust-contact"
                    value={form.contactName}
                    onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-email">
                    Billing Email
                  </label>
                  <input
                    id="cust-email"
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-currency">
                    Currency
                  </label>
                  <select
                    id="cust-currency"
                    value={form.currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cust-tax">
                    Tax / VAT ID
                  </label>
                  <input
                    id="cust-tax"
                    value={form.taxId}
                    onChange={(e) => setForm({ ...form, taxId: e.target.value })}
                    placeholder="e.g. DE298451209 or EIN"
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="cust-street">
                  Billing Street Address
                </label>
                <input
                  id="cust-street"
                  value={form.billingAddress.street}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      billingAddress: {
                        ...form.billingAddress,
                        street: e.target.value,
                      },
                    })
                  }
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <input
                  aria-label="City"
                  placeholder="City"
                  value={form.billingAddress.city}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      billingAddress: { ...form.billingAddress, city: e.target.value },
                    })
                  }
                  className="is-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  aria-label="State"
                  placeholder="State"
                  value={form.billingAddress.state}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      billingAddress: { ...form.billingAddress, state: e.target.value },
                    })
                  }
                  className="is-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  aria-label="Postal Code"
                  placeholder="Postal"
                  value={form.billingAddress.postalCode}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      billingAddress: {
                        ...form.billingAddress,
                        postalCode: e.target.value,
                      },
                    })
                  }
                  className="is-input rounded-xl px-3 py-2 text-xs"
                />
                <input
                  aria-label="Country"
                  placeholder="Country"
                  value={form.billingAddress.country}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      billingAddress: {
                        ...form.billingAddress,
                        country: e.target.value,
                      },
                    })
                  }
                  className="is-input rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="cust-notes">
                  Notes
                </label>
                <textarea
                  id="cust-notes"
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div
              className="flex justify-end gap-2 px-5 py-3.5"
              style={{
                borderTop: '1px solid var(--color-line-light)',
                backgroundColor: 'var(--color-surface-secondary)',
              }}
            >
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="is-btn-secondary rounded-xl px-4 py-2 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="invoiceshelf-customer-save-btn"
                className="is-btn-primary rounded-xl px-4 py-2 text-xs font-bold"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
