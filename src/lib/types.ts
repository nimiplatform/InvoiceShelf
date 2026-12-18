export type ThemePreference = 'auto' | 'light' | 'dark';

export type DiscountType = 'fixed' | 'percentage';

export type InvoiceStatus = 'draft' | 'sent' | 'viewed' | 'overdue' | 'paid';

export type EstimateStatus =
  | 'draft'
  | 'sent'
  | 'viewed'
  | 'accepted'
  | 'rejected'
  | 'expired';

export type PaymentMethod =
  | 'Bank Transfer'
  | 'Wire Transfer'
  | 'Stripe'
  | 'Credit Card'
  | 'PayPal'
  | 'Check'
  | 'Cash';

export type NavSection =
  | 'dashboard'
  | 'invoices'
  | 'estimates'
  | 'customers'
  | 'items'
  | 'payments';

export interface BillingAddress {
  readonly street: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

export interface Customer {
  readonly id: string;
  readonly name: string;
  readonly companyName: string;
  readonly contactName: string;
  readonly email: string;
  readonly phone: string;
  readonly billingAddress: BillingAddress;
  readonly currency: string;
  readonly taxId: string;
  readonly notes: string;
  readonly createdAt: string;
}

export interface CatalogItem {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly unit: string;
  readonly unitPrice: number;
  readonly taxRate: number;
  readonly category: string;
  readonly createdAt: string;
}

export interface LineItem {
  readonly id: string;
  readonly itemId?: string;
  readonly name: string;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string;
  readonly unitPrice: number;
  readonly discountType: DiscountType;
  readonly discount: number;
  readonly taxRate: number;
}

export interface LineItemComputed {
  readonly gross: number;
  readonly discountAmount: number;
  readonly netAmount: number;
  readonly taxAmount: number;
  readonly total: number;
}

export interface DocumentTotals {
  readonly subtotal: number;
  readonly itemDiscountTotal: number;
  readonly documentDiscountAmount: number;
  readonly totalDiscount: number;
  readonly taxableAmount: number;
  readonly taxTotal: number;
  readonly grandTotal: number;
}

export interface Invoice {
  readonly id: string;
  readonly number: string;
  readonly customerId: string;
  readonly status: InvoiceStatus;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly currency: string;
  readonly referenceNumber: string;
  readonly items: readonly LineItem[];
  readonly discountType: DiscountType;
  readonly discount: number;
  readonly notes: string;
  readonly terms: string;
  readonly paidAmount: number;
  readonly sourceEstimateId?: string;
  readonly sourceKimaiEntryIds?: readonly string[];
  readonly ezBookkeepingRecordedAt?: string;
  readonly ezBookkeepingAccountName?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Estimate {
  readonly id: string;
  readonly number: string;
  readonly customerId: string;
  readonly status: EstimateStatus;
  readonly issueDate: string;
  readonly expiryDate: string;
  readonly currency: string;
  readonly referenceNumber: string;
  readonly items: readonly LineItem[];
  readonly discountType: DiscountType;
  readonly discount: number;
  readonly notes: string;
  readonly terms: string;
  readonly convertedInvoiceId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Payment {
  readonly id: string;
  readonly number: string;
  readonly invoiceId: string;
  readonly customerId: string;
  readonly date: string;
  readonly amount: number;
  readonly currency: string;
  readonly method: PaymentMethod;
  readonly reference: string;
  readonly notes: string;
  readonly ezBookkeepingRecordedAt?: string;
  readonly ezBookkeepingAccountName?: string;
  readonly createdAt: string;
}

export interface CompanyProfile {
  readonly name: string;
  readonly tagline: string;
  readonly email: string;
  readonly phone: string;
  readonly website: string;
  readonly address: BillingAddress;
  readonly taxId: string;
  readonly defaultCurrency: string;
  readonly defaultTaxRate: number;
  readonly defaultPaymentTermsDays: number;
  readonly defaultTermsText: string;
  readonly invoicePrefix: string;
  readonly estimatePrefix: string;
  readonly paymentPrefix: string;
}

export interface InvoiceShelfWorkspace {
  readonly version: 1;
  readonly theme: ThemePreference;
  readonly company: CompanyProfile;
  readonly customers: readonly Customer[];
  readonly catalogItems: readonly CatalogItem[];
  readonly invoices: readonly Invoice[];
  readonly estimates: readonly Estimate[];
  readonly payments: readonly Payment[];
}

export interface MonthlyChartPoint {
  readonly monthKey: string;
  readonly label: string;
  readonly invoiced: number;
  readonly collected: number;
}

export interface DashboardMetrics {
  readonly baseCurrency: string;
  readonly amountDue: number;
  readonly unpaidInvoicesCount: number;
  readonly overdueTotal: number;
  readonly overdueCount: number;
  readonly paidThisYear: number;
  readonly draftCount: number;
  readonly totalInvoicesCount: number;
  readonly openEstimatesCount: number;
  readonly acceptedEstimatesCount: number;
  readonly monthlySeries: readonly MonthlyChartPoint[];
}
