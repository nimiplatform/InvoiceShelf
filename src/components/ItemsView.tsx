import React, { useMemo, useState } from 'react';
import { Edit3, FilePlus2, Plus, Search, Trash2, X } from 'lucide-react';
import { createId, formatMoney } from '@/lib/calculations';
import type { CatalogItem, InvoiceShelfWorkspace } from '@/lib/types';

interface ItemsViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly onSaveItem: (item: CatalogItem) => void;
  readonly onDeleteItem: (itemId: string) => void;
  readonly onBillItem: (item: CatalogItem) => void;
}

function emptyItem(defaultTaxRate: number): CatalogItem {
  return {
    id: '',
    name: '',
    description: '',
    unit: 'hr',
    unitPrice: 125,
    taxRate: defaultTaxRate,
    category: 'Consulting',
    createdAt: '',
  };
}

export const ItemsView: React.FC<ItemsViewProps> = ({
  workspace,
  onSaveItem,
  onDeleteItem,
  onBillItem,
}) => {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<CatalogItem>(() =>
    emptyItem(workspace.company.defaultTaxRate),
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return workspace.catalogItems;
    return workspace.catalogItems.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [workspace.catalogItems, search]);

  const openNew = () => {
    setForm(emptyItem(workspace.company.defaultTaxRate));
    setModalOpen(true);
  };

  const openEdit = (item: CatalogItem) => {
    setForm({ ...item });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    onSaveItem({
      ...form,
      id: form.id || createId('item'),
      name: form.name.trim(),
      description: form.description.trim(),
      unit: form.unit.trim() || 'hr',
      unitPrice: Math.max(0, Number(form.unitPrice) || 0),
      taxRate: Math.max(0, Math.min(100, Number(form.taxRate) || 0)),
      category: form.category.trim() || 'Service',
      createdAt: form.createdAt || new Date().toISOString(),
    });
    setModalOpen(false);
  };

  return (
    <div className="space-y-5" data-testid="invoiceshelf-items-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Items Catalog
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Reusable freelance services, standard rates, and default tax settings
          </p>
        </div>

        <button
          type="button"
          data-testid="invoiceshelf-new-item-btn"
          onClick={openNew}
          className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
        >
          <Plus className="h-4 w-4" />
          <span>New Item</span>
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
            placeholder="Search service items..."
            className="is-input w-full rounded-xl py-1.5 pr-3 pl-8 text-xs"
          />
        </div>
        <span className="text-xs font-semibold" style={{ color: 'var(--color-muted)' }}>
          {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      <div className="is-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                className="text-[11px] font-bold uppercase"
                style={{
                  backgroundColor: 'var(--color-surface-secondary)',
                  color: 'var(--color-muted)',
                }}
              >
                <th className="px-4 py-3">Item / Service</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Rate</th>
                <th className="px-4 py-3 text-right">Default Tax</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr
                  key={item.id}
                  data-testid="invoiceshelf-catalog-row"
                  style={{ borderTop: '1px solid var(--color-line-light)' }}
                >
                  <td className="px-4 py-3.5">
                    <div className="font-bold" style={{ color: 'var(--color-heading)' }}>
                      {item.name}
                    </div>
                    {item.description && (
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        {item.description}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className="rounded-lg px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--color-surface-secondary)',
                        color: 'var(--color-body)',
                      }}
                    >
                      {item.category}
                    </span>
                  </td>
                  <td className="tabular-nums px-4 py-3.5 text-right font-extrabold" style={{ color: 'var(--color-heading)' }}>
                    {formatMoney(item.unitPrice, workspace.company.defaultCurrency)} / {item.unit}
                  </td>
                  <td className="tabular-nums px-4 py-3.5 text-right" style={{ color: 'var(--color-muted)' }}>
                    {item.taxRate > 0 ? `${item.taxRate}%` : '0%'}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onBillItem(item)}
                        className="is-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold"
                      >
                        <FilePlus2 className="h-3 w-3" />
                        <span>Invoice</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        className="is-btn-secondary rounded-lg p-1.5"
                        title="Edit item"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        className="is-btn-secondary rounded-lg p-1.5"
                        title="Delete item"
                      >
                        <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md overflow-hidden rounded-2xl border shadow-2xl"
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
                {form.id ? 'Edit Service Item' : 'New Service Item'}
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

            <div className="space-y-3 px-5 py-4">
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="cat-name">
                  Item Name *
                </label>
                <input
                  id="cat-name"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="cat-desc">
                  Description
                </label>
                <textarea
                  id="cat-desc"
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cat-price">
                    Unit Price
                  </label>
                  <input
                    id="cat-price"
                    type="number"
                    min="0"
                    step="any"
                    value={form.unitPrice}
                    onChange={(e) =>
                      setForm({ ...form, unitPrice: Number(e.target.value) || 0 })
                    }
                    className="is-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cat-unit">
                    Unit
                  </label>
                  <input
                    id="cat-unit"
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    className="is-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold" htmlFor="cat-tax">
                    Tax %
                  </label>
                  <input
                    id="cat-tax"
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={form.taxRate}
                    onChange={(e) =>
                      setForm({ ...form, taxRate: Number(e.target.value) || 0 })
                    }
                    className="is-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="cat-category">
                  Category
                </label>
                <input
                  id="cat-category"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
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
                className="is-btn-primary rounded-xl px-4 py-2 text-xs font-bold"
              >
                Save Item
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
