# InvoiceShelf

Create freelancer estimates, issue itemized invoices, preview print-ready PDFs, and track client payments—completely local-first with zero account wall.

## What you can do today

- **Review receivables at a glance**: Open directly into your invoicing dashboard with Amount Due, Overdue total, Paid this year, Draft invoices count, a 12-month Invoiced vs Collected chart, and recent invoices and estimates.
- **Draft invoices & estimates with precision**: Manage customers, reusable service items, dynamic line items (quantity, unit, unit price, per-item or document discount, and tax rates), status transitions (`Draft`, `Sent`, `Viewed`, `Overdue`, `Paid`, `Accepted`), one-click **Convert Estimate → Invoice**, **Record Payment**, and clean **Print / PDF Preview** sheets.
- **Manage customers, items, payments, and backups**: Store client billing addresses, currencies, and tax IDs; maintain your reusable service catalog; log partial or full payments; and export or import JSON backups and CSV tables anytime.
- **Use Nimi AI on demand**:
  - **AI Billing Drafter**: Open the on-demand drawer to turn natural-language project scopes or work notes into itemized invoice or estimate drafts ready to save in one click, or draft polite overdue payment reminder emails tailored to any unpaid invoice.
- **Connect your freelance billing flywheel**:
  - **Import Unbilled from Kimai**: Pull unbilled billable hours from a running Kimai app (`io.github.nimiplatform.kimai.timesheets.v1`) directly into a new Draft Invoice.
  - **Record Payment in ezBookkeeping**: Send any paid invoice directly to a running ezBookkeeping ledger (`io.github.nimiplatform.ezbookkeeping.ledger.v1`) as a reviewed `income` entry.

## Setup and sign-in

- No sign-in or Nimi PC connection is required to create customers, items, estimates, invoices, payments, print previews, or JSON/CSV exports.
- Connecting to Nimi PC is requested only on demand when you use the **AI Billing Drafter** (`billing_drafter` text slot), **Import Unbilled from Kimai**, or **Record Payment in ezBookkeeping**. Model configuration is managed in Nimi Center, and cross-app integration permissions are managed under Nimi Home Integrations.

## Data and storage

- Business profile settings, customers, service catalog items, estimates, invoices, and payments are stored locally in your browser's `localStorage` so your billing workspace stays private and works offline.
- No PHP server, external database, third-party analytics, or cloud account is required.
- When you invoke the AI Billing Drafter, only the project scope or selected invoice context you submit is sent through your chosen Nimi Runtime model.

## Limits and help

- Print / PDF export uses your browser's built-in print-to-PDF sheet (`window.print()`) with dedicated print styling rather than a server-side PDF renderer.
- Cross-app Kimai import and ezBookkeeping income recording require the partner app to be open in Nimi with integration permission granted.
- Adapted from the AGPL-3.0-licensed [InvoiceShelf](https://github.com/InvoiceShelf/InvoiceShelf) project. Report Nimi adaptation issues at [nimiplatform/InvoiceShelf](https://github.com/nimiplatform/InvoiceShelf/issues).
