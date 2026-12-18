import React from 'react';
import {
  ArrowRightLeft,
  BookCheck,
  Printer,
  Wallet,
  X,
} from 'lucide-react';
import {
  computeDocumentTotals,
  computeLineItem,
  formatAddressLines,
  formatMoney,
  getEffectiveEstimateStatus,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
} from '@/lib/calculations';
import type {
  CompanyProfile,
  Customer,
  Estimate,
  Invoice,
} from '@/lib/types';
import { InvoiceShelfLogo } from './InvoiceShelfLogo';
import { StatusBadge } from './StatusBadge';

interface PrintPreviewModalProps {
  readonly open: boolean;
  readonly invoice: Invoice | null;
  readonly estimate: Estimate | null;
  readonly company: CompanyProfile;
  readonly customer: Customer | undefined;
  readonly todayIso: string;
  readonly onClose: () => void;
  readonly onRecordPayment?: (invoice: Invoice) => void;
  readonly onSendToEzBookkeeping?: (invoice: Invoice) => void;
  readonly onConvertEstimate?: (estimate: Estimate) => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  open,
  invoice,
  estimate,
  company,
  customer,
  todayIso,
  onClose,
  onRecordPayment,
  onSendToEzBookkeeping,
  onConvertEstimate,
}) => {
  if (!open || (!invoice && !estimate)) return null;

  const isInvoice = Boolean(invoice);
  const doc = (invoice ?? estimate)!;
  const totals = computeDocumentTotals(doc.items, doc.discountType, doc.discount);
  const balanceDue = invoice ? getInvoiceBalanceDue(invoice) : totals.grandTotal;
  const effectiveStatus = invoice
    ? getEffectiveInvoiceStatus(invoice, todayIso)
    : getEffectiveEstimateStatus(estimate!, todayIso);

  const companyAddr = formatAddressLines(company.address);
  const customerAddr = customer ? formatAddressLines(customer.billingAddress) : [];

  return (
    <div
      className="print-sheet-wrapper fixed inset-0 z-50 flex flex-col overflow-y-auto bg-slate-900/70 p-4 backdrop-blur-xs md:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Print and PDF Preview"
      data-testid="invoiceshelf-pdf-preview-modal"
    >
      {/* Floating Preview Toolbar */}
      <div className="no-print mx-auto mb-4 flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-xl">
        <div className="flex items-center gap-3">
          <span className="text-sm font-extrabold">
            {isInvoice ? 'Invoice' : 'Estimate'} {doc.number}
          </span>
          <StatusBadge status={effectiveStatus} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {invoice && effectiveStatus !== 'paid' && onRecordPayment && (
            <button
              type="button"
              onClick={() => onRecordPayment(invoice)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>Record Payment</span>
            </button>
          )}
          {invoice && effectiveStatus === 'paid' && onSendToEzBookkeeping && (
            <button
              type="button"
              onClick={() => onSendToEzBookkeeping(invoice)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
            >
              <BookCheck className="h-3.5 w-3.5" />
              <span>Record Payment in ezBookkeeping</span>
            </button>
          )}
          {estimate && onConvertEstimate && (
            <button
              type="button"
              onClick={() => onConvertEstimate(estimate)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>Convert → Invoice</span>
            </button>
          )}
          <button
            type="button"
            data-testid="invoiceshelf-print-btn"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-xs font-extrabold text-slate-900 hover:bg-slate-100"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print / Save PDF</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="rounded-xl p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Authentic Printable Paper Sheet */}
      <article className="print-sheet relative mx-auto w-full max-w-4xl rounded-2xl bg-white p-8 text-slate-900 shadow-2xl md:p-12">
        {/* Subtle Status Stamp for Paid / Overdue / Accepted */}
        {(effectiveStatus === 'paid' ||
          effectiveStatus === 'overdue' ||
          effectiveStatus === 'accepted') && (
          <div
            className="pointer-events-none absolute top-10 right-10 -rotate-12 rounded-xl border-2 px-4 py-1 text-xs font-black tracking-widest uppercase opacity-80"
            style={{
              borderColor:
                effectiveStatus === 'overdue' ? '#b42318' : '#157f3d',
              color: effectiveStatus === 'overdue' ? '#b42318' : '#157f3d',
            }}
          >
            {effectiveStatus}
          </div>
        )}

        {/* Issuer Header */}
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-200 pb-6">
          <div>
            <InvoiceShelfLogo size={38} showWordmark={false} />
            <h1 className="mt-3 text-xl font-black tracking-tight text-slate-900">
              {company.name}
            </h1>
            {company.tagline && (
              <p className="text-xs text-slate-500">{company.tagline}</p>
            )}
            <div className="mt-2 space-y-0.5 text-xs text-slate-600">
              {companyAddr.map((line) => (
                <div key={line}>{line}</div>
              ))}
              <div>
                {[company.email, company.phone].filter(Boolean).join(' · ')}
              </div>
              {company.taxId && (
                <div className="font-medium text-slate-700">
                  Tax ID: {company.taxId}
                </div>
              )}
            </div>
          </div>

          <div className="text-right">
            <div className="text-3xl font-black tracking-tight text-indigo-700 uppercase">
              {isInvoice ? 'INVOICE' : 'ESTIMATE'}
            </div>
            <div className="mt-1 text-base font-bold text-slate-800">
              {doc.number}
            </div>
            <dl className="mt-4 space-y-1 text-xs">
              <div className="flex justify-end gap-3">
                <dt className="text-slate-500">Issue Date:</dt>
                <dd className="tabular-nums font-semibold text-slate-800">
                  {doc.issueDate}
                </dd>
              </div>
              <div className="flex justify-end gap-3">
                <dt className="text-slate-500">
                  {isInvoice ? 'Due Date:' : 'Valid Until:'}
                </dt>
                <dd className="tabular-nums font-semibold text-slate-800">
                  {invoice ? invoice.dueDate : estimate!.expiryDate}
                </dd>
              </div>
              {doc.referenceNumber && (
                <div className="flex justify-end gap-3">
                  <dt className="text-slate-500">Reference:</dt>
                  <dd className="font-semibold text-slate-800">
                    {doc.referenceNumber}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </header>

        {/* Bill To & Amount Summary Strip */}
        <section className="mt-6 flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Bill To
            </div>
            <div className="mt-1 text-base font-extrabold text-slate-900">
              {customer?.companyName || customer?.name || 'Client'}
            </div>
            {customer?.contactName && (
              <div className="text-xs font-medium text-slate-700">
                Attn: {customer.contactName}
              </div>
            )}
            <div className="mt-1 space-y-0.5 text-xs text-slate-600">
              {customerAddr.map((line) => (
                <div key={line}>{line}</div>
              ))}
              {customer?.email && <div>{customer.email}</div>}
              {customer?.taxId && (
                <div className="font-medium text-slate-700">
                  Tax / VAT ID: {customer.taxId}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-5 py-3.5 text-right">
            <div className="text-[11px] font-bold tracking-wider text-indigo-700 uppercase">
              {isInvoice ? 'Balance Due' : 'Estimate Total'}
            </div>
            <div className="tabular-nums mt-1 text-2xl font-black text-indigo-950">
              {formatMoney(balanceDue, doc.currency)}
            </div>
            <div className="text-[11px] text-indigo-700/80">
              Currency: {doc.currency}
            </div>
          </div>
        </section>

        {/* Itemized Line Items Table */}
        <section className="mt-8 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b-2 border-slate-900 text-[11px] font-bold tracking-wide text-slate-600 uppercase">
                <th className="py-2.5 pr-4">Item &amp; Description</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Unit Price</th>
                <th className="px-3 py-2.5 text-right">Discount</th>
                <th className="px-3 py-2.5 text-right">Tax</th>
                <th className="py-2.5 pl-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {doc.items.map((item) => {
                const c = computeLineItem(item);
                return (
                  <tr key={item.id}>
                    <td className="py-3.5 pr-4">
                      <div className="font-bold text-slate-900">{item.name}</div>
                      {item.description && (
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {item.description}
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums px-3 py-3.5 text-right text-slate-700">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="tabular-nums px-3 py-3.5 text-right text-slate-700">
                      {formatMoney(item.unitPrice, doc.currency)}
                    </td>
                    <td className="tabular-nums px-3 py-3.5 text-right text-slate-600">
                      {c.discountAmount > 0
                        ? `−${formatMoney(c.discountAmount, doc.currency)}`
                        : '—'}
                    </td>
                    <td className="tabular-nums px-3 py-3.5 text-right text-slate-600">
                      {item.taxRate > 0 ? `${item.taxRate}%` : '—'}
                    </td>
                    <td className="tabular-nums py-3.5 pl-3 text-right font-bold text-slate-900">
                      {formatMoney(c.total, doc.currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* Financial Summary */}
        <section className="mt-6 flex justify-end">
          <dl className="w-full max-w-xs space-y-2 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Subtotal</dt>
              <dd className="tabular-nums font-semibold text-slate-800">
                {formatMoney(totals.subtotal, doc.currency)}
              </dd>
            </div>
            {totals.totalDiscount > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Discount</dt>
                <dd className="tabular-nums font-semibold text-emerald-700">
                  −{formatMoney(totals.totalDiscount, doc.currency)}
                </dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-500">Tax</dt>
              <dd className="tabular-nums font-semibold text-slate-800">
                {formatMoney(totals.taxTotal, doc.currency)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-extrabold text-slate-900">
              <dt>Total</dt>
              <dd className="tabular-nums">
                {formatMoney(totals.grandTotal, doc.currency)}
              </dd>
            </div>
            {invoice && invoice.paidAmount > 0 && (
              <>
                <div className="flex justify-between text-emerald-700">
                  <dt className="font-medium">Payments Received</dt>
                  <dd className="tabular-nums font-bold">
                    −{formatMoney(invoice.paidAmount, doc.currency)}
                  </dd>
                </div>
                <div className="flex justify-between border-t-2 border-slate-900 pt-2 text-base font-black text-indigo-700">
                  <dt>Balance Due</dt>
                  <dd className="tabular-nums">
                    {formatMoney(balanceDue, doc.currency)}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </section>

        {/* Notes & Terms */}
        {(doc.notes || doc.terms) && (
          <footer className="mt-10 grid grid-cols-1 gap-4 border-t border-slate-200 pt-6 text-xs md:grid-cols-2">
            {doc.notes && (
              <div>
                <div className="font-bold tracking-wide text-slate-400 uppercase">
                  Notes
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-600">
                  {doc.notes}
                </p>
              </div>
            )}
            {doc.terms && (
              <div>
                <div className="font-bold tracking-wide text-slate-400 uppercase">
                  Terms &amp; Payment Instructions
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-600">
                  {doc.terms}
                </p>
              </div>
            )}
          </footer>
        )}
      </article>
    </div>
  );
};
