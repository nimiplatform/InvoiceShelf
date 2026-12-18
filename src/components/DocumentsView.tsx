import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookCheck,
  Copy,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  Loader2,
  Mail,
  Search,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  formatMoney,
  getEffectiveEstimateStatus,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  getInvoiceTotals,
} from '@/lib/calculations';
import type {
  Estimate,
  EstimateStatus,
  Invoice,
  InvoiceShelfWorkspace,
  InvoiceStatus,
} from '@/lib/types';
import { StatusBadge } from './StatusBadge';

interface InvoicesViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly kimaiBusy: boolean;
  readonly ezBusyInvoiceId: string | null;
  readonly onNewInvoice: () => void;
  readonly onEditInvoice: (invoice: Invoice) => void;
  readonly onDuplicateInvoice: (invoice: Invoice) => void;
  readonly onDeleteInvoice: (invoiceId: string) => void;
  readonly onUpdateInvoiceStatus: (invoiceId: string, status: InvoiceStatus) => void;
  readonly onPreviewInvoice: (invoice: Invoice) => void;
  readonly onRecordPayment: (invoice: Invoice) => void;
  readonly onSendToEzBookkeeping: (invoice: Invoice) => void;
  readonly onImportKimai: () => void;
  readonly onOpenAiDrafter: (invoiceForReminder?: Invoice) => void;
}

const INVOICE_FILTERS: ReadonlyArray<{ readonly value: 'all' | InvoiceStatus; readonly label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
];

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  workspace,
  todayIso,
  kimaiBusy,
  ezBusyInvoiceId,
  onNewInvoice,
  onEditInvoice,
  onDuplicateInvoice,
  onDeleteInvoice,
  onUpdateInvoiceStatus,
  onPreviewInvoice,
  onRecordPayment,
  onSendToEzBookkeeping,
  onImportKimai,
  onOpenAiDrafter,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');

  const customerMap = useMemo(
    () => new Map(workspace.customers.map((c) => [c.id, c])),
    [workspace.customers],
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...workspace.invoices]
      .filter((inv) => {
        const eff = getEffectiveInvoiceStatus(inv, todayIso);
        if (statusFilter !== 'all' && eff !== statusFilter) return false;
        if (customerFilter !== 'all' && inv.customerId !== customerFilter) return false;
        if (!q) return true;
        const customerName = customerMap.get(inv.customerId)?.name.toLowerCase() ?? '';
        return (
          inv.number.toLowerCase().includes(q) ||
          customerName.includes(q) ||
          inv.referenceNumber.toLowerCase().includes(q) ||
          inv.items.some((li) => li.name.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number));
  }, [workspace.invoices, search, statusFilter, customerFilter, todayIso, customerMap]);

  return (
    <div className="space-y-5" data-testid="invoiceshelf-invoices-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Invoices
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Issue itemized invoices, log client payments, and sync paid income with ezBookkeeping
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="invoiceshelf-import-kimai-btn"
            onClick={onImportKimai}
            disabled={kimaiBusy}
            className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            {kimaiBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" style={{ color: 'var(--color-primary-600)' }} />
            )}
            <span>Import Unbilled from Kimai</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAiDrafter()}
            className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--color-primary-600)' }} />
            <span>AI Drafter</span>
          </button>

          <button
            type="button"
            data-testid="invoiceshelf-new-invoice-btn"
            onClick={onNewInvoice}
            className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>New Invoice</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="is-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-1">
          {INVOICE_FILTERS.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                data-testid={`invoiceshelf-invoice-filter-${f.value}`}
                onClick={() => setStatusFilter(f.value)}
                className="rounded-lg px-3 py-1.5 text-xs font-bold transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--color-primary-600)',
                        color: 'var(--color-on-primary)',
                      }
                    : { color: 'var(--color-muted)' }
                }
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--color-muted)' }}
            />
            <input
              type="text"
              data-testid="invoiceshelf-invoice-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoices..."
              className="is-input rounded-xl py-1.5 pr-3 pl-8 text-xs"
            />
          </div>

          <select
            aria-label="Filter by customer"
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            className="is-input rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            <option value="all">All Customers</option>
            {workspace.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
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
                <th className="px-4 py-3">Number</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Total / Balance</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map((inv) => {
                const customer = customerMap.get(inv.customerId);
                const totals = getInvoiceTotals(inv);
                const balance = getInvoiceBalanceDue(inv);
                const effStatus = getEffectiveInvoiceStatus(inv, todayIso);

                return (
                  <tr
                    key={inv.id}
                    data-testid="invoiceshelf-invoice-row"
                    data-invoice-number={inv.number}
                    style={{ borderTop: '1px solid var(--color-line-light)' }}
                  >
                    <td className="px-4 py-3.5">
                      <div className="font-extrabold" style={{ color: 'var(--color-heading)' }}>
                        {inv.number}
                      </div>
                      {inv.referenceNumber && (
                        <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                          Ref: {inv.referenceNumber}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold" style={{ color: 'var(--color-heading)' }}>
                        {customer?.name ?? 'Unknown'}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        {inv.items.length} {inv.items.length === 1 ? 'item' : 'items'}
                      </div>
                    </td>
                    <td className="tabular-nums px-4 py-3.5">
                      <div style={{ color: 'var(--color-heading)' }}>Issued {inv.issueDate}</div>
                      <div
                        className="text-[11px]"
                        style={{
                          color:
                            effStatus === 'overdue'
                              ? 'var(--color-status-red)'
                              : 'var(--color-muted)',
                        }}
                      >
                        Due {inv.dueDate}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={effStatus} />
                        <select
                          aria-label={`Change status for ${inv.number}`}
                          value={inv.status}
                          onChange={(e) =>
                            onUpdateInvoiceStatus(inv.id, e.target.value as InvoiceStatus)
                          }
                          className="rounded-md border bg-transparent px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            borderColor: 'var(--color-line-light)',
                            color: 'var(--color-muted)',
                          }}
                        >
                          <option value="draft">Draft</option>
                          <option value="sent">Sent</option>
                          <option value="viewed">Viewed</option>
                          <option value="overdue">Overdue</option>
                          <option value="paid">Paid</option>
                        </select>
                      </div>
                    </td>
                    <td className="tabular-nums px-4 py-3.5 text-right">
                      <div className="text-sm font-extrabold" style={{ color: 'var(--color-heading)' }}>
                        {formatMoney(totals.grandTotal, inv.currency)}
                      </div>
                      <div
                        className="text-[11px]"
                        style={{
                          color:
                            balance === 0
                              ? 'var(--color-status-green)'
                              : 'var(--color-muted)',
                        }}
                      >
                        {balance === 0
                          ? 'Paid in full'
                          : `Balance ${formatMoney(balance, inv.currency)}`}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          data-testid="invoiceshelf-preview-invoice-btn"
                          onClick={() => onPreviewInvoice(inv)}
                          title="Print / PDF Preview"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid="invoiceshelf-edit-invoice-btn"
                          onClick={() => onEditInvoice(inv)}
                          title="Edit Invoice"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        {effStatus !== 'paid' && (
                          <button
                            type="button"
                            data-testid="invoiceshelf-record-payment-btn"
                            onClick={() => onRecordPayment(inv)}
                            className="is-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold"
                          >
                            <Wallet className="h-3 w-3" />
                            <span>Record Payment</span>
                          </button>
                        )}
                        {effStatus === 'overdue' && (
                          <button
                            type="button"
                            data-testid="invoiceshelf-draft-reminder-btn"
                            onClick={() => onOpenAiDrafter(inv)}
                            className="is-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold"
                          >
                            <Mail className="h-3 w-3" style={{ color: 'var(--color-status-red)' }} />
                            <span>Remind</span>
                          </button>
                        )}
                        {effStatus === 'paid' && (
                          <button
                            type="button"
                            data-testid="invoiceshelf-send-ezbookkeeping-btn"
                            disabled={ezBusyInvoiceId === inv.id}
                            onClick={() => onSendToEzBookkeeping(inv)}
                            className="is-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold"
                          >
                            {ezBusyInvoiceId === inv.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <BookCheck
                                className="h-3.5 w-3.5"
                                style={{ color: 'var(--color-status-green)' }}
                              />
                            )}
                            <span>
                              {inv.ezBookkeepingRecordedAt
                                ? 'Booked in ezBookkeeping'
                                : 'Record Payment in ezBookkeeping'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDuplicateInvoice(inv)}
                          title="Duplicate Invoice"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid="invoiceshelf-delete-invoice-btn"
                          onClick={() => onDeleteInvoice(inv.id)}
                          title="Delete Invoice"
                          className="is-btn-secondary rounded-lg p-1.5 hover:border-red-500/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredInvoices.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    No invoices match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface EstimatesViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly onNewEstimate: () => void;
  readonly onEditEstimate: (estimate: Estimate) => void;
  readonly onDeleteEstimate: (estimateId: string) => void;
  readonly onUpdateEstimateStatus: (estimateId: string, status: EstimateStatus) => void;
  readonly onPreviewEstimate: (estimate: Estimate) => void;
  readonly onConvertEstimate: (estimate: Estimate) => void;
  readonly onOpenAiDrafter: () => void;
}

const ESTIMATE_FILTERS: ReadonlyArray<{ readonly value: 'all' | EstimateStatus; readonly label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'expired', label: 'Expired' },
  { value: 'rejected', label: 'Rejected' },
];

export const EstimatesView: React.FC<EstimatesViewProps> = ({
  workspace,
  todayIso,
  onNewEstimate,
  onEditEstimate,
  onDeleteEstimate,
  onUpdateEstimateStatus,
  onPreviewEstimate,
  onConvertEstimate,
  onOpenAiDrafter,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EstimateStatus>('all');

  const customerMap = useMemo(
    () => new Map(workspace.customers.map((c) => [c.id, c])),
    [workspace.customers],
  );

  const filteredEstimates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...workspace.estimates]
      .filter((est) => {
        const eff = getEffectiveEstimateStatus(est, todayIso);
        if (statusFilter !== 'all' && eff !== statusFilter) return false;
        if (!q) return true;
        const customerName = customerMap.get(est.customerId)?.name.toLowerCase() ?? '';
        return (
          est.number.toLowerCase().includes(q) ||
          customerName.includes(q) ||
          est.referenceNumber.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number));
  }, [workspace.estimates, search, statusFilter, todayIso, customerMap]);

  return (
    <div className="space-y-5" data-testid="invoiceshelf-estimates-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Estimates
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Prepare client quotes and convert approved estimates to invoices in 1 click
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenAiDrafter}
            className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--color-primary-600)' }} />
            <span>AI Scope → Estimate</span>
          </button>

          <button
            type="button"
            data-testid="invoiceshelf-new-estimate-btn"
            onClick={onNewEstimate}
            className="is-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>New Estimate</span>
          </button>
        </div>
      </div>

      <div className="is-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-1">
          {ESTIMATE_FILTERS.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => setStatusFilter(f.value)}
                className="rounded-lg px-3 py-1.5 text-xs font-bold transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--color-primary-600)',
                        color: 'var(--color-on-primary)',
                      }
                    : { color: 'var(--color-muted)' }
                }
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--color-muted)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search estimates..."
            className="is-input rounded-xl py-1.5 pr-3 pl-8 text-xs"
          />
        </div>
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
                <th className="px-4 py-3">Number</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Estimate Total</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredEstimates.map((est) => {
                const customer = customerMap.get(est.customerId);
                const totals = getInvoiceTotals(est);
                const effStatus = getEffectiveEstimateStatus(est, todayIso);

                return (
                  <tr
                    key={est.id}
                    data-testid="invoiceshelf-estimate-row"
                    data-estimate-number={est.number}
                    style={{ borderTop: '1px solid var(--color-line-light)' }}
                  >
                    <td className="px-4 py-3.5">
                      <div className="font-extrabold" style={{ color: 'var(--color-heading)' }}>
                        {est.number}
                      </div>
                      {est.referenceNumber && (
                        <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                          Ref: {est.referenceNumber}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold" style={{ color: 'var(--color-heading)' }}>
                        {customer?.name ?? 'Unknown'}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        {est.items.length} {est.items.length === 1 ? 'item' : 'items'}
                      </div>
                    </td>
                    <td className="tabular-nums px-4 py-3.5">
                      <div style={{ color: 'var(--color-heading)' }}>Issued {est.issueDate}</div>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        Expires {est.expiryDate}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={effStatus} />
                        <select
                          aria-label={`Change status for ${est.number}`}
                          value={est.status}
                          onChange={(e) =>
                            onUpdateEstimateStatus(est.id, e.target.value as EstimateStatus)
                          }
                          className="rounded-md border bg-transparent px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            borderColor: 'var(--color-line-light)',
                            color: 'var(--color-muted)',
                          }}
                        >
                          <option value="draft">Draft</option>
                          <option value="sent">Sent</option>
                          <option value="viewed">Viewed</option>
                          <option value="accepted">Accepted</option>
                          <option value="rejected">Rejected</option>
                          <option value="expired">Expired</option>
                        </select>
                      </div>
                    </td>
                    <td className="tabular-nums px-4 py-3.5 text-right">
                      <div className="text-sm font-extrabold" style={{ color: 'var(--color-heading)' }}>
                        {formatMoney(totals.grandTotal, est.currency)}
                      </div>
                      {est.convertedInvoiceId && (
                        <div className="text-[11px]" style={{ color: 'var(--color-status-green)' }}>
                          Converted to invoice
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPreviewEstimate(est)}
                          title="Print / PDF Preview"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditEstimate(est)}
                          title="Edit Estimate"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid="invoiceshelf-convert-estimate-btn"
                          onClick={() => onConvertEstimate(est)}
                          className="is-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold"
                        >
                          <ArrowRightLeft className="h-3 w-3" />
                          <span>Convert → Invoice</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteEstimate(est.id)}
                          title="Delete Estimate"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredEstimates.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    No estimates match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
