# InvoiceShelf

Manage customers, estimates, recurring and one-off invoices, credit notes, expenses, client payments, and PDF documents locally on your computer with the full upstream InvoiceShelf PHP, Laravel, Vue, and SQLite invoicing engine.

## What you can do today

- **Run full local invoicing with zero cloud setup**: Open directly into your local InvoiceShelf dashboard backed by an embedded loopback PHP 8.5 + Laravel + SQLite server—create customers, reusable items, tax types, estimates, invoices, recurring schedules, credit notes, expenses, and payment allocations.
- **Generate real PDFs and financial reports**: Render invoice, estimate, payment receipt, profit-and-loss, tax summary, and customer statement PDFs directly via InvoiceShelf's built-in DomPDF engine.
- **Use the on-demand AI Billing Copilot (`Alt+I`)**:
  - Draft itemized invoice line items grounded in your existing customers and service catalog rates.
  - Generate polite, accurate overdue payment follow-up emails using live invoice numbers, due dates, and balances from your local SQLite database.
  - Review receivables aging summaries (`Current`, `1–30d`, `31–60d`, `61–90d`, `90+d`) and cashflow collection metrics.
- **Connect your local finance apps**:
  - **Record Paid Invoice in ezBookkeeping**: Send paid invoice income directly to a running ezBookkeeping ledger (`io.github.nimiplatform.ezbookkeeping.ledger.v1` / `ledger.record_transaction`) with strict ledger binding.
  - **Share live billing data with other Nimi Apps**: Expose read-only `billing.list_invoices` and `billing.aging_summary` (`io.github.nimiplatform.invoiceshelf.billing.v1`) when you explicitly grant permission in Nimi Home Integrations.

## Setup and sign-in

- No Nimi sign-in or internet connection is required for invoicing, customer management, payment tracking, PDF generation, or reporting. On first launch, InvoiceShelf initializes your local SQLite workspace and signs you into your local owner profile automatically (`admin@invoiceshelf.com` / `invoiceshelf@123`, editable anytime in Settings).
- Connecting to Nimi PC is requested only on demand when you invoke the **AI Billing Copilot** (`assistant` text slot) or **Record Paid Invoice in ezBookkeeping**. Manage models in Nimi Center and cross-app permissions under Nimi Home → Integrations.

## Data and storage

- All billing data stays on this PC inside the Nimi Host profile's Electron `userData` directory under `invoiceshelf-data/`:
  - `invoiceshelf-data/database.sqlite` — SQLite database for companies, customers, items, estimates, invoices, credit notes, payments, taxes, expenses, and settings.
  - `invoiceshelf-data/storage/` — Generated PDFs, uploaded logos and attachments, DomPDF font cache, Laravel file sessions, cache, and logs.
  - `invoiceshelf-data/.env` — Local Laravel runtime configuration and persistent `APP_KEY`.
- Outbound announcement feeds, remote DomPDF fetches, and in-app self-updates are disabled by default so the app makes no direct external network requests on your behalf.
- When you use the AI Billing Copilot, only the prompt and live billing summary context you request are sent through your chosen Nimi Runtime model.

## Limits and help

- Email delivery and optional third-party payment or storage drivers remain inactive until you configure SMTP or driver credentials in InvoiceShelf Settings.
- Cross-app ezBookkeeping income recording requires ezBookkeeping to be open in Nimi with integration permission granted.
- Built on the AGPL-3.0-licensed [InvoiceShelf](https://github.com/InvoiceShelf/InvoiceShelf) project. Report Nimi packaging or integration issues at [nimiplatform/InvoiceShelf](https://github.com/nimiplatform/InvoiceShelf/issues).
