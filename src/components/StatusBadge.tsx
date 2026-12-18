import React from 'react';
import type { EstimateStatus, InvoiceStatus } from '@/lib/types';

type AnyStatus = InvoiceStatus | EstimateStatus;

const STATUS_STYLE: Record<
  AnyStatus,
  { readonly label: string; readonly color: string; readonly bg: string }
> = {
  draft: {
    label: 'Draft',
    color: 'var(--color-status-gray)',
    bg: 'var(--color-status-gray-bg)',
  },
  sent: {
    label: 'Sent',
    color: 'var(--color-status-blue)',
    bg: 'var(--color-status-blue-bg)',
  },
  viewed: {
    label: 'Viewed',
    color: 'var(--color-status-purple)',
    bg: 'var(--color-status-purple-bg)',
  },
  overdue: {
    label: 'Overdue',
    color: 'var(--color-status-red)',
    bg: 'var(--color-status-red-bg)',
  },
  paid: {
    label: 'Paid',
    color: 'var(--color-status-green)',
    bg: 'var(--color-status-green-bg)',
  },
  accepted: {
    label: 'Accepted',
    color: 'var(--color-status-green)',
    bg: 'var(--color-status-green-bg)',
  },
  rejected: {
    label: 'Rejected',
    color: 'var(--color-status-red)',
    bg: 'var(--color-status-red-bg)',
  },
  expired: {
    label: 'Expired',
    color: 'var(--color-status-yellow)',
    bg: 'var(--color-status-yellow-bg)',
  },
};

export const StatusBadge: React.FC<{ readonly status: AnyStatus }> = ({ status }) => {
  const meta = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase"
      style={{ backgroundColor: meta.bg, color: meta.color }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: meta.color }}
      />
      {meta.label}
    </span>
  );
};
