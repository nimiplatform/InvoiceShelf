import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  addDaysIso,
  computeDocumentTotals,
  computeLineItem,
  createId,
  formatMoney,
  nextSequenceNumber,
  SUPPORTED_CURRENCIES,
} from '@/lib/calculations';
import type {
  DiscountType,
  Estimate,
  EstimateStatus,
  Invoice,
  InvoiceShelfWorkspace,
  InvoiceStatus,
  LineItem,
} from '@/lib/types';

export type EditorDocumentKind = 'invoice' | 'estimate';

export interface DocumentEditorInitialDraft {
  readonly kind: EditorDocumentKind;
  readonly existingInvoice?: Invoice;
  readonly existingEstimate?: Estimate;
  readonly prefill?: {
    readonly customerId?: string;
    readonly currency?: string;
    readonly issueDate?: string;
    readonly dueDate?: string;
    readonly referenceNumber?: string;
    readonly items?: readonly LineItem[];
    readonly discountType?: DiscountType;
    readonly discount?: number;
    readonly notes?: string;
    readonly terms?: string;
  };
}

interface DocumentEditorModalProps {
  readonly open: boolean;
  readonly draft: DocumentEditorInitialDraft | null;
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly onClose: () => void;
  readonly onSaveInvoice: (invoice: Invoice) => void;
  readonly onSaveEstimate: (estimate: Estimate) => void;
}

function createEmptyLineItem(defaultTaxRate: number): LineItem {
  return {
    id: createId('li'),
    name: '',
    description: '',
    quantity: 1,
    unit: 'hr',
    unitPrice: 0,
    discountType: 'fixed',
    discount: 0,
    taxRate: defaultTaxRate,
  };
}

export const DocumentEditorModal: React.FC<DocumentEditorModalProps> = ({
  open,
  draft,
  workspace,
  todayIso,
  onClose,
  onSaveInvoice,
  onSaveEstimate,
}) => {
  const kind: EditorDocumentKind = draft?.kind ?? 'invoice';
  const editingDoc =
    kind === 'invoice' ? draft?.existingInvoice : draft?.existingEstimate;

  const [number, setNumber] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [currency, setCurrency] = useState(workspace.company.defaultCurrency);
  const [status, setStatus] = useState<string>('draft');
  const [issueDate, setIssueDate] = useState(todayIso);
  const [dueOrExpiryDate, setDueOrExpiryDate] = useState(
    addDaysIso(todayIso, workspace.company.defaultPaymentTermsDays),
  );
  const [referenceNumber, setReferenceNumber] = useState('');
  const [items, setItems] = useState<LineItem[]>([]);
  const [discountType, setDiscountType] = useState<DiscountType>('fixed');
  const [discount, setDiscount] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !draft) return;
    setValidationError(null);

    if (draft.kind === 'invoice' && draft.existingInvoice) {
      const inv = draft.existingInvoice;
      setNumber(inv.number);
      setCustomerId(inv.customerId);
      setCurrency(inv.currency);
      setStatus(inv.status);
      setIssueDate(inv.issueDate);
      setDueOrExpiryDate(inv.dueDate);
      setReferenceNumber(inv.referenceNumber);
      setItems(inv.items.map((i) => ({ ...i })));
      setDiscountType(inv.discountType);
      setDiscount(inv.discount);
      setNotes(inv.notes);
      setTerms(inv.terms);
      return;
    }

    if (draft.kind === 'estimate' && draft.existingEstimate) {
      const est = draft.existingEstimate;
      setNumber(est.number);
      setCustomerId(est.customerId);
      setCurrency(est.currency);
      setStatus(est.status);
      setIssueDate(est.issueDate);
      setDueOrExpiryDate(est.expiryDate);
      setReferenceNumber(est.referenceNumber);
      setItems(est.items.map((i) => ({ ...i })));
      setDiscountType(est.discountType);
      setDiscount(est.discount);
      setNotes(est.notes);
      setTerms(est.terms);
      return;
    }

    const prefill = draft.prefill;
    const defaultCustomerId =
      prefill?.customerId || workspace.customers[0]?.id || '';
    const defaultCustomer = workspace.customers.find(
      (c) => c.id === defaultCustomerId,
    );

    setNumber(
      draft.kind === 'invoice'
        ? nextSequenceNumber(
            workspace.invoices.map((i) => i.number),
            workspace.company.invoicePrefix || 'INV',
          )
        : nextSequenceNumber(
            workspace.estimates.map((e) => e.number),
            workspace.company.estimatePrefix || 'EST',
          ),
    );
    setCustomerId(defaultCustomerId);
    setCurrency(
      prefill?.currency ||
        defaultCustomer?.currency ||
        workspace.company.defaultCurrency ||
        'USD',
    );
    setStatus('draft');
    const issue = prefill?.issueDate || todayIso;
    setIssueDate(issue);
    setDueOrExpiryDate(
      prefill?.dueDate ||
        addDaysIso(
          issue,
          draft.kind === 'estimate'
            ? 30
            : workspace.company.defaultPaymentTermsDays || 14,
        ),
    );
    setReferenceNumber(prefill?.referenceNumber || '');
    setItems(
      prefill?.items && prefill.items.length > 0
        ? prefill.items.map((i) => ({ ...i, id: i.id || createId('li') }))
        : [createEmptyLineItem(workspace.company.defaultTaxRate)],
    );
    setDiscountType(prefill?.discountType || 'fixed');
    setDiscount(prefill?.discount ?? 0);
    setNotes(prefill?.notes || '');
    setTerms(prefill?.terms || workspace.company.defaultTermsText);
  }, [open, draft, workspace, todayIso]);

  const totals = useMemo(
    () => computeDocumentTotals(items, discountType, discount),
    [items, discountType, discount],
  );

  if (!open || !draft) return null;

  const handleCustomerChange = (nextId: string) => {
    setCustomerId(nextId);
    const chosen = workspace.customers.find((c) => c.id === nextId);
    if (chosen?.currency) {
      setCurrency(chosen.currency);
    }
  };

  const updateLineItem = (id: string, patch: Partial<LineItem>) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const applyCatalogItemToLine = (lineId: string, catalogId: string) => {
    const cat = workspace.catalogItems.find((item) => item.id === catalogId);
    if (!cat) return;
    updateLineItem(lineId, {
      itemId: cat.id,
      name: cat.name,
      description: cat.description,
      unit: cat.unit,
      unitPrice: cat.unitPrice,
      taxRate: cat.taxRate,
    });
  };

  const addLineItem = () => {
    setItems((prev) => [...prev, createEmptyLineItem(workspace.company.defaultTaxRate)]);
  };

  const removeLineItem = (id: string) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((item) => item.id !== id) : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) {
      setValidationError('Please select a customer before saving.');
      return;
    }
    const validItems = items.filter((i) => i.name.trim().length > 0);
    if (validItems.length === 0) {
      setValidationError('Add at least one named line item.');
      return;
    }

    const nowIso = new Date().toISOString();
    if (kind === 'invoice') {
      const existing = draft.existingInvoice;
      const saved: Invoice = {
        id: existing?.id ?? createId('inv'),
        number: number.trim() || 'INV-000001',
        customerId,
        status: status as InvoiceStatus,
        issueDate,
        dueDate: dueOrExpiryDate,
        currency,
        referenceNumber: referenceNumber.trim(),
        items: validItems,
        discountType,
        discount: Math.max(0, Number(discount) || 0),
        notes: notes.trim(),
        terms: terms.trim(),
        paidAmount:
          status === 'paid' && (!existing || existing.paidAmount === 0)
            ? totals.grandTotal
            : existing?.paidAmount ?? 0,
        sourceEstimateId: existing?.sourceEstimateId,
        sourceKimaiEntryIds: existing?.sourceKimaiEntryIds,
        ezBookkeepingRecordedAt: existing?.ezBookkeepingRecordedAt,
        ezBookkeepingAccountName: existing?.ezBookkeepingAccountName,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      onSaveInvoice(saved);
    } else {
      const existing = draft.existingEstimate;
      const saved: Estimate = {
        id: existing?.id ?? createId('est'),
        number: number.trim() || 'EST-000001',
        customerId,
        status: status as EstimateStatus,
        issueDate,
        expiryDate: dueOrExpiryDate,
        currency,
        referenceNumber: referenceNumber.trim(),
        items: validItems,
        discountType,
        discount: Math.max(0, Number(discount) || 0),
        notes: notes.trim(),
        terms: terms.trim(),
        convertedInvoiceId: existing?.convertedInvoiceId,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      onSaveEstimate(saved);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoiceshelf-editor-title"
      data-testid="invoiceshelf-doc-editor"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--color-surface)',
          borderColor: 'var(--color-line-default)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom: '1px solid var(--color-line-light)' }}
        >
          <div>
            <h2
              id="invoiceshelf-editor-title"
              className="text-lg font-extrabold"
              style={{ color: 'var(--color-heading)' }}
            >
              {editingDoc
                ? `Edit ${kind === 'invoice' ? 'Invoice' : 'Estimate'} ${number}`
                : `New ${kind === 'invoice' ? 'Invoice' : 'Estimate'}`}
            </h2>
            <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
              Itemized billing studio with live subtotal, discount, and tax calculation
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
            style={{ color: 'var(--color-muted)' }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {validationError && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--color-status-red-bg)',
                color: 'var(--color-status-red)',
              }}
            >
              {validationError}
            </div>
          )}

          {/* Metadata Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="doc-customer">
                Customer
              </label>
              <select
                id="doc-customer"
                data-testid="invoiceshelf-editor-customer"
                value={customerId}
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs font-medium"
              >
                {workspace.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.currency})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="doc-number">
                {kind === 'invoice' ? 'Invoice Number' : 'Estimate Number'}
              </label>
              <input
                id="doc-number"
                data-testid="invoiceshelf-editor-number"
                type="text"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs font-bold"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="doc-status">
                Status
              </label>
              <select
                id="doc-status"
                data-testid="invoiceshelf-editor-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs font-medium"
              >
                {kind === 'invoice' ? (
                  <>
                    <option value="draft">Draft</option>
                    <option value="sent">Sent</option>
                    <option value="viewed">Viewed</option>
                    <option value="overdue">Overdue</option>
                    <option value="paid">Paid</option>
                  </>
                ) : (
                  <>
                    <option value="draft">Draft</option>
                    <option value="sent">Sent</option>
                    <option value="viewed">Viewed</option>
                    <option value="accepted">Accepted</option>
                    <option value="rejected">Rejected</option>
                    <option value="expired">Expired</option>
                  </>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="doc-issue-date">
                Issue Date
              </label>
              <input
                id="doc-issue-date"
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="doc-due-date">
                {kind === 'invoice' ? 'Due Date' : 'Expiry Date'}
              </label>
              <input
                id="doc-due-date"
                type="date"
                value={dueOrExpiryDate}
                onChange={(e) => setDueOrExpiryDate(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="doc-currency">
                  Currency
                </label>
                <select
                  id="doc-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="is-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} ({c.symbol.trim()})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="doc-ref">
                  Ref / PO #
                </label>
                <input
                  id="doc-ref"
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="PO-1042"
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Dynamic Line Items */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3
                className="text-xs font-extrabold tracking-wide uppercase"
                style={{ color: 'var(--color-muted)' }}
              >
                Line Items
              </h3>
              <button
                type="button"
                data-testid="invoiceshelf-add-line-item-btn"
                onClick={addLineItem}
                className="is-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Line Item</span>
              </button>
            </div>

            <div className="space-y-3">
              {items.map((item, idx) => {
                const computed = computeLineItem(item);
                return (
                  <div
                    key={item.id}
                    data-testid="invoiceshelf-line-item-row"
                    className="rounded-xl border p-3.5"
                    style={{
                      backgroundColor: 'var(--color-surface-secondary)',
                      borderColor: 'var(--color-line-light)',
                    }}
                  >
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                      <div className="space-y-2 md:col-span-5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            data-testid={`invoiceshelf-item-name-${idx}`}
                            value={item.name}
                            onChange={(e) =>
                              updateLineItem(item.id, { name: e.target.value })
                            }
                            placeholder="Item or service name"
                            className="is-input w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                          />
                          {workspace.catalogItems.length > 0 && (
                            <select
                              aria-label="Pick from catalog"
                              value=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  applyCatalogItemToLine(item.id, e.target.value);
                                }
                              }}
                              className="is-input max-w-[130px] rounded-lg px-2 py-1.5 text-[11px]"
                            >
                              <option value="">Catalog…</option>
                              {workspace.catalogItems.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) =>
                            updateLineItem(item.id, { description: e.target.value })
                          }
                          placeholder="Deliverable details or period covered"
                          className="is-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2 md:col-span-4">
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase" style={{ color: 'var(--color-muted)' }}>
                            Qty
                          </label>
                          <input
                            type="number"
                            data-testid={`invoiceshelf-item-qty-${idx}`}
                            min="0"
                            step="any"
                            value={item.quantity}
                            onChange={(e) =>
                              updateLineItem(item.id, {
                                quantity: Number(e.target.value) || 0,
                              })
                            }
                            className="is-input tabular-nums w-full rounded-lg px-2 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase" style={{ color: 'var(--color-muted)' }}>
                            Unit
                          </label>
                          <input
                            type="text"
                            value={item.unit}
                            onChange={(e) =>
                              updateLineItem(item.id, { unit: e.target.value })
                            }
                            className="is-input w-full rounded-lg px-2 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase" style={{ color: 'var(--color-muted)' }}>
                            Unit Price
                          </label>
                          <input
                            type="number"
                            data-testid={`invoiceshelf-item-price-${idx}`}
                            min="0"
                            step="any"
                            value={item.unitPrice}
                            onChange={(e) =>
                              updateLineItem(item.id, {
                                unitPrice: Number(e.target.value) || 0,
                              })
                            }
                            className="is-input tabular-nums w-full rounded-lg px-2 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 items-end gap-2 md:col-span-3">
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase" style={{ color: 'var(--color-muted)' }}>
                            Discount
                          </label>
                          <div className="flex">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.discount}
                              onChange={(e) =>
                                updateLineItem(item.id, {
                                  discount: Number(e.target.value) || 0,
                                })
                              }
                              className="is-input tabular-nums w-full rounded-l-lg px-2 py-1.5 text-xs"
                            />
                            <select
                              aria-label="Line discount type"
                              value={item.discountType}
                              onChange={(e) =>
                                updateLineItem(item.id, {
                                  discountType: e.target.value as DiscountType,
                                })
                              }
                              className="is-input rounded-r-lg border-l-0 px-1 py-1.5 text-[10px] font-bold"
                            >
                              <option value="fixed">$</option>
                              <option value="percentage">%</option>
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase" style={{ color: 'var(--color-muted)' }}>
                            Tax %
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="any"
                            value={item.taxRate}
                            onChange={(e) =>
                              updateLineItem(item.id, {
                                taxRate: Number(e.target.value) || 0,
                              })
                            }
                            className="is-input tabular-nums w-full rounded-lg px-2 py-1.5 text-xs"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-1 pb-1">
                          <div className="tabular-nums text-right">
                            <div className="text-[10px] uppercase" style={{ color: 'var(--color-muted)' }}>
                              Line Total
                            </div>
                            <div
                              className="text-xs font-extrabold"
                              style={{ color: 'var(--color-heading)' }}
                            >
                              {formatMoney(computed.total, currency)}
                            </div>
                          </div>
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeLineItem(item.id)}
                              aria-label="Remove line item"
                              className="rounded-lg p-1 hover:bg-red-500/10"
                              style={{ color: 'var(--color-status-red)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Notes + Summary */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="doc-notes">
                  Notes to Client
                </label>
                <textarea
                  id="doc-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Thank you for your business!"
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold" htmlFor="doc-terms">
                  Payment / Validity Terms
                </label>
                <textarea
                  id="doc-terms"
                  rows={2}
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  placeholder="Net 14 via ACH / Wire Transfer."
                  className="is-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div
              className="space-y-2.5 rounded-2xl border p-4 lg:col-span-5"
              style={{
                backgroundColor: 'var(--color-surface-secondary)',
                borderColor: 'var(--color-line-light)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--color-muted)' }}>Subtotal</span>
                <span className="tabular-nums font-bold" style={{ color: 'var(--color-heading)' }}>
                  {formatMoney(totals.subtotal, currency)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span style={{ color: 'var(--color-muted)' }}>Document Discount</span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={discount}
                    onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                    className="is-input tabular-nums w-20 rounded-lg px-2 py-1 text-right text-xs"
                  />
                  <select
                    aria-label="Document discount type"
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                    className="is-input rounded-lg px-2 py-1 text-xs font-bold"
                  >
                    <option value="fixed">Fixed</option>
                    <option value="percentage">%</option>
                  </select>
                </div>
              </div>

              {totals.totalDiscount > 0 && (
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--color-muted)' }}>Total Discount</span>
                  <span
                    className="tabular-nums font-bold"
                    style={{ color: 'var(--color-status-green)' }}
                  >
                    −{formatMoney(totals.totalDiscount, currency)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--color-muted)' }}>Tax Total</span>
                <span className="tabular-nums font-bold" style={{ color: 'var(--color-heading)' }}>
                  {formatMoney(totals.taxTotal, currency)}
                </span>
              </div>

              <div
                className="flex items-center justify-between border-t pt-2.5 text-sm font-extrabold"
                style={{
                  borderColor: 'var(--color-line-default)',
                  color: 'var(--color-heading)',
                }}
              >
                <span>Grand Total</span>
                <span
                  data-testid="invoiceshelf-editor-grand-total"
                  className="tabular-nums text-lg"
                  style={{ color: 'var(--color-primary-600)' }}
                >
                  {formatMoney(totals.grandTotal, currency)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 px-6 py-4"
          style={{
            borderTop: '1px solid var(--color-line-light)',
            backgroundColor: 'var(--color-surface-secondary)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="is-btn-secondary rounded-xl px-4 py-2 text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="invoiceshelf-editor-save-btn"
            className="is-btn-primary rounded-xl px-5 py-2 text-xs font-bold"
          >
            {editingDoc
              ? `Save ${kind === 'invoice' ? 'Invoice' : 'Estimate'}`
              : `Create ${kind === 'invoice' ? 'Invoice' : 'Estimate'}`}
          </button>
        </div>
      </form>
    </div>
  );
};
