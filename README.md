# InvoiceShelf (Nimi App)

Local-first freelancer estimates, invoices, and payment tracking adapted from [InvoiceShelf](https://github.com/InvoiceShelf/InvoiceShelf) (upstream baseline commit `59a418750d0869542a9ddc09d04d095de53a8257`).

## Key Capabilities

- **Dashboard**: Amount Due, Overdue total, Paid this year, Draft invoices count, 12-month Invoiced vs Collected SVG chart, and recent invoices & estimates tables.
- **Invoices & Estimates Studio**: Full CRUD, customer selector, dynamic line items with discounts and tax rates, 1-click **Convert Estimate → Invoice**, **Record Payment**, and clean **Print / PDF Preview**.
- **Customers, Items Catalog & Payments**: Full client CRUD (billing address, currency, tax ID), reusable service items catalog, payment ledger, and JSON/CSV export & import.
- **On-Demand Nimi AI (`billing_drafter`)**: Scope-to-Invoice & Estimate Drafter and Overdue Payment Reminder Drafter inside an on-demand drawer (`<nimi-model-pill slot-id="billing_drafter" />` mounted only inside the drawer).
- **Cross-App Integration (`integration.consume`)**:
  - **Import Unbilled from Kimai** (`io.github.nimiplatform.kimai.timesheets.v1` → `timesheets.list_unbilled`)
  - **Record Payment in ezBookkeeping** (`io.github.nimiplatform.ezbookkeeping.ledger.v1` → `ledger.record_transaction`, `type: 'income'`)

## Development & Verification

```bash
pnpm install
pnpm run sync
pnpm run test:app
pnpm run build
pnpm run build:web
pnpm run check
pnpm run pack
```

## License

Preserves the upstream [GNU Affero General Public License v3.0](LICENSE).
