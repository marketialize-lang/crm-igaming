# Finance

> **Management accounting; does not replace official accounting.** Everything is configurable by the owner under **Finance > Settings**. Permissions: `finance.read` (view) and `finance.manage` (change, settle, close periods); owner/admin only.

## What it does
- **Editable chart of accounts** (revenue, cost, expense) with an iGaming default: GGR, royalties, payment fees, gaming taxes, bonuses, marketing/media, influencers, payroll, commissions, servers/software, rent, messaging, other. Names in pt/en/zh. **Cost centers** (brand, country, sector), **financial accounts** (bank, wallet, payment channel, crypto, cash) and **suppliers/customers**.
- **Multi-currency**: each entry stores its currency, the FX rate of its date and the amount in the tenant's base currency (rates come from FX; a currency without a rate is refused).
- **Payables / Receivables**: due date, installments (exact sum; remainder on the last), recurrence (weekly, monthly, yearly; generated up to the horizon without duplicates), link attachment, partial or full settlement, settlement reversal. Status: open, partial, overdue, paid/received, canceled. Due-date alerts (configurable days).
- **Automatic entries** (idempotent by source key, traceable in `source_ref`, each source can be turned off): daily Real profit result (GGR, royalty, fees, tax, bonus; accrual only), closed payroll (`payroll_closed` / `payroll_reopened` from `hr_events`), approved (payable) and paid (settled) influencer statements, 提成 (off by default: employees linked to a user already get it through payroll) and messaging costs (WhatsApp BM and SMS). The scheduler runs the job; **Sync now** forces it.
- **Cash flow** realized (settlements) and forecast (open items; overdue counted today) by day/week/month, with balance per account and, if enabled, the withdrawal radar forecast. **Reconciliation**: import the CSV statement (date, description, amount or debit/credit); suggestions by exact amount + date + description; matching an open item creates the settlement on the statement date.
- **P&L** monthly, consolidated, by brand or by country (gaming revenue → net profit), month-over-month comparison and **budget vs actual** per category.
- **Closed period**: no new entries, no amount/category/date change, no cancellation (API and database trigger; automatic sources skip it). Reopening requires a reason and is audited (`fin_period_events` + `audit_log`).
- CSV export of entries, payables, receivables, cash flow, P&L and budget.

## API (`/api/v1/finance`)
`config`, `lists`, `categories`, `cost-centers`, `accounts`, `parties`, `entries` (+`/:id/settle`, `/:id/cancel`, `/:id/settlements`), `settlements/:id` (DELETE), `recurrences`, `periods` (+`/:p/close`, `/:p/reopen`), `budgets`, `summary`, `alerts`, `balances`, `cashflow`, `dre`, `budget-vs-actual`, `export?type=...`, `sync`, `recon/{import,lines,auto}`.
