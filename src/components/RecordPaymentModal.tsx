import React, { useEffect, useState } from 'react';
import { Wallet, X } from 'lucide-react';
import {
  createId,
  formatMoney,
  getInvoiceBalanceDue,
  nextSequenceNumber,
  roundMoney,
} from '@/lib/calculations';
import type {
  Customer,
  Invoice,
  InvoiceShelfWorkspace,
  Payment,
  PaymentMethod,
} from '@/lib/types';

interface RecordPaymentModalProps {
  readonly open: boolean;
  readonly invoice: Invoice | null;
  readonly customer: Customer | undefined;
  readonly workspace: InvoiceShelfWorkspace;
  readonly todayIso: string;
  readonly onClose: () => void;
  readonly onConfirmPayment: (payment: Payment) => void;
}

const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'Bank Transfer',
  'Wire Transfer',
  'Stripe',
  'Credit Card',
  'PayPal',
  'Check',
  'Cash',
];

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  open,
  invoice,
  customer,
  workspace,
  todayIso,
  onClose,
  onConfirmPayment,
}) => {
  const [paymentNumber, setPaymentNumber] = useState('');
  const [date, setDate] = useState(todayIso);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Bank Transfer');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open || !invoice) return;
    const balance = getInvoiceBalanceDue(invoice);
    setPaymentNumber(
      nextSequenceNumber(
        workspace.payments.map((p) => p.number),
        workspace.company.paymentPrefix || 'PAY',
      ),
    );
    setDate(todayIso);
    setAmount(balance.toFixed(2));
    setMethod('Bank Transfer');
    setReference('');
    setNotes(`Payment for ${invoice.number}`);
  }, [open, invoice, workspace, todayIso]);

  if (!open || !invoice) return null;

  const balanceDue = getInvoiceBalanceDue(invoice);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = roundMoney(Number(amount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return;

    const payment: Payment = {
      id: createId('pay'),
      number: paymentNumber.trim() || 'PAY-000001',
      invoiceId: invoice.id,
      customerId: invoice.customerId,
      date,
      amount: parsedAmount,
      currency: invoice.currency,
      method,
      reference: reference.trim(),
      notes: notes.trim(),
      createdAt: new Date().toISOString(),
    };
    onConfirmPayment(payment);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-payment-title"
      data-testid="invoiceshelf-record-payment-modal"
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
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--color-status-green-bg)',
                color: 'var(--color-status-green)',
              }}
            >
              <Wallet className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="record-payment-title"
                className="text-base font-extrabold"
                style={{ color: 'var(--color-heading)' }}
              >
                Record Payment
              </h2>
              <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
                {invoice.number} · {customer?.name ?? 'Client'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment modal"
            className="rounded-lg p-1.5"
            style={{ color: 'var(--color-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div
            className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--color-surface-secondary)' }}
          >
            <span style={{ color: 'var(--color-muted)' }}>Remaining Balance Due</span>
            <span
              className="tabular-nums text-sm font-extrabold"
              style={{ color: 'var(--color-heading)' }}
            >
              {formatMoney(balanceDue, invoice.currency)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="pay-number">
                Payment #
              </label>
              <input
                id="pay-number"
                type="text"
                value={paymentNumber}
                onChange={(e) => setPaymentNumber(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="pay-date">
                Payment Date
              </label>
              <input
                id="pay-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="pay-amount">
                Amount ({invoice.currency})
              </label>
              <input
                id="pay-amount"
                data-testid="invoiceshelf-payment-amount-input"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="is-input tabular-nums w-full rounded-xl px-3 py-2 text-xs font-bold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold" htmlFor="pay-method">
                Payment Mode
              </label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="is-input w-full rounded-xl px-3 py-2 text-xs"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold" htmlFor="pay-ref">
              Transaction / Wire Reference
            </label>
            <input
              id="pay-ref"
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. ACH-49201 or Stripe charge ID"
              className="is-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold" htmlFor="pay-notes">
              Notes
            </label>
            <textarea
              id="pay-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="is-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-2 px-5 py-3.5"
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
            data-testid="invoiceshelf-confirm-payment-btn"
            className="is-btn-primary rounded-xl px-4 py-2 text-xs font-bold"
          >
            Save Payment
          </button>
        </div>
      </form>
    </div>
  );
};
