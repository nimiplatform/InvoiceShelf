import React from 'react';

interface InvoiceShelfLogoProps {
  readonly size?: number;
  readonly showWordmark?: boolean;
  readonly lightText?: boolean;
}

export const InvoiceShelfLogo: React.FC<InvoiceShelfLogoProps> = ({
  size = 34,
  showWordmark = true,
  lightText = false,
}) => (
  <div className="inline-flex items-center gap-2.5 select-none">
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="is-logo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5b4be6" />
          <stop offset="1" stopColor="#2a2175" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="11" fill="url(#is-logo-grad)" />
      <g transform="translate(23 24) scale(0.8) translate(-24 -24)">
        <path
          d="M12,11 a4,4 0 0 1 4,-4 h16 a4,4 0 0 1 4,4 v22 l-2,4 l-2,-4 l-2,4 l-2,-4 l-2,4 l-2,-4 l-2,4 l-2,-4 l-2,4 l-2,-4 l-2,4 l-2,-4 Z"
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path
          d="M17 16h14M17 21.5h9"
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.78"
        />
        <circle cx="33" cy="33" r="11.4" fill="#3c309f" />
        <circle cx="33" cy="33" r="9" fill="#ffffff" />
        <path
          d="M29.2 33.2 l2.6 2.7 l4.6 -5.6"
          stroke="#5b4be6"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
    {showWordmark && (
      <span className="text-lg font-extrabold tracking-tight">
        <span style={{ color: lightText ? '#f4f3ff' : 'var(--color-heading)' }}>
          Invoice
        </span>
        <span style={{ color: lightText ? '#a79dff' : 'var(--color-primary-600)' }}>
          Shelf
        </span>
      </span>
    )}
  </div>
);
