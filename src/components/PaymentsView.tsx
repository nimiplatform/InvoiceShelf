import React, { useMemo, useState } from 'react';
import { BookCheck, Download, Loader2, Search, Trash2 } from 'lucide-react';
import { exportPaymentsCsv, formatMoney } from '@/lib/calculations';
import { downloadTextFile } from '@/lib/storage';
import type { Invoice, InvoiceShelfWorkspace, Payment } from '@/lib/types';

interface PaymentsViewProps {
  readonly workspace: InvoiceShelfWorkspace;
  readonly ezBusyPaymentId: string | null;
  readonly onDeletePayment: (paymentId: string) => void;
  readonly onSendPaymentToEzBookkeeping: (payment: Payment, invoice: Invoice | undefined) => void;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  workspace,
  ezBusyPaymentId,
  onDeletePayment,
  onSendPaymentToEzBookkeeping,
}) => {
  const [search, setSearch] = useState('');

  const customerMap = useMemo(
    () => new Map(workspace.customers.map((c) => [c.id, c])),
    [workspace.customers],
  );
  const invoiceMap = useMemo(
    () => new Map(workspace.invoices.map((i) => [i.id, i])),
    [workspace.invoices],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...workspace.payments]
      .filter((pay) => {
        if (!q) return true;
        const cust = customerMap.get(pay.customerId)?.name.toLowerCase() ?? '';
        const invNum = invoiceMap.get(pay.invoiceId)?.number.toLowerCase() ?? '';
        return (
          pay.number.toLowerCase().includes(q) ||
          cust.includes(q) ||
          invNum.includes(q) ||
          pay.method.toLowerCase().includes(q) ||
          pay.reference.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  }, [workspace.payments, search, customerMap, invoiceMap]);

  const handleExportCsv = () => {
    const csv = exportPaymentsCsv(
      workspace.payments,
      workspace.customers,
      workspace.invoices,
    );
    downloadTextFile('invoiceshelf-payments.csv', csv, 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-5" data-testid="invoiceshelf-payments-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--color-heading)' }}
          >
            Payments
          </h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--color-muted)' }}>
            Received client payment ledger with CSV export and ezBookkeeping income sync
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="is-btn-secondary inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export Payments CSV</span>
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
            placeholder="Search payments, invoices, or methods..."
            className="is-input w-full rounded-xl py-1.5 pr-3 pl-8 text-xs"
          />
        </div>
        <span className="text-xs font-semibold" style={{ color: 'var(--color-muted)' }}>
          {filtered.length} {filtered.length === 1 ? 'payment' : 'payments'}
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
                <th className="px-4 py-3">Payment #</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer &amp; Invoice</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((pay) => {
                const customer = customerMap.get(pay.customerId);
                const invoice = invoiceMap.get(pay.invoiceId);
                return (
                  <tr
                    key={pay.id}
                    data-testid="invoiceshelf-payment-row"
                    style={{ borderTop: '1px solid var(--color-line-light)' }}
                  >
                    <td className="px-4 py-3.5">
                      <div className="font-extrabold" style={{ color: 'var(--color-heading)' }}>
                        {pay.number}
                      </div>
                      {pay.reference && (
                        <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                          {pay.reference}
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums px-4 py-3.5" style={{ color: 'var(--color-heading)' }}>
                      {pay.date}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold" style={{ color: 'var(--color-heading)' }}>
                        {customer?.name ?? 'Unknown'}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--color-muted)' }}>
                        {invoice ? invoice.number : 'Unlinked'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className="rounded-lg px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--color-surface-secondary)',
                          color: 'var(--color-body)',
                        }}
                      >
                        {pay.method}
                      </span>
                    </td>
                    <td
                      className="tabular-nums px-4 py-3.5 text-right text-sm font-extrabold"
                      style={{ color: 'var(--color-status-green)' }}
                    >
                      +{formatMoney(pay.amount, pay.currency)}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          data-testid="invoiceshelf-send-ezbookkeeping-btn"
                          disabled={ezBusyPaymentId === pay.id}
                          onClick={() => onSendPaymentToEzBookkeeping(pay, invoice)}
                          className="is-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold"
                        >
                          {ezBusyPaymentId === pay.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <BookCheck
                              className="h-3.5 w-3.5"
                              style={{ color: 'var(--color-status-green)' }}
                            />
                          )}
                          <span>
                            {pay.ezBookkeepingRecordedAt
                              ? 'Booked in ezBookkeeping'
                              : 'Record Payment in ezBookkeeping'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePayment(pay.id)}
                          title="Delete payment"
                          className="is-btn-secondary rounded-lg p-1.5"
                        >
                          <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--color-status-red)' }} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-xs"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    No payments recorded yet.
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
