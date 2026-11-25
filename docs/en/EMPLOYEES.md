# Employees (HR)

> **Configurable rules; confirm with your accountant.** The system embeds no country's labor law: tolerances, overtime, night differential, charges and taxes are set by the owner under **Employees > HR settings**.

## What it does
- **Records**: name, document (encrypted), job title, department, brands, country, currency, free-text contract type, hire/termination dates, salary (monthly, daily or hourly), time zone, schedule, optional link to a system user. Personal data and salary: `hr.manage` only (owner/admin). Managers (`hr.team`) see team punches and schedules, without salary or document. Employees see only their own.
- **Time clock**: in, break start/end, out, using **server** time, the employee's time zone, IP and device. From the panel (Time clock tab) or the `/punch?k=<key>` page with employee ID + PIN (5 wrong tries lock it for 15 min). Adjustments only by a manager, with a reason, in a separate table: the original record is never changed or deleted (the app only has INSERT/SELECT) and everything is audited.
- **Schedules**: hours per weekday; end equal to or before start = overnight shift crossing midnight (belongs to the day it started).
- **Occurrences**: absence, medical leave, vacation, day off, other; paid or unpaid.
- **Monthly timesheet**: worked, expected, overtime, lateness, night, absences, time bank. CSV and print-ready HTML (save as PDF).
- **Payroll per period** (`YYYY-MM`): earnings (salary, overtime × multiplier, night differential, commission imported from Team & 提成, bonus), deductions (absences, lateness, advances and the items you define as % of base, % of earnings or fixed, per country), net in the employee's currency and total in base currency (rate of the period's last day).

## Rules
- No schedule = no absences, lateness or overtime. Lateness/early leave within tolerance is ignored; beyond it, all counts. Overtime = worked − expected, if above the overtime tolerance.
- Optional minimum break: any shortfall is deducted from worked time.
- **Time bank** mode: overtime and lateness go to the balance (opening + movements), not to payroll.
- Monthly staff: absences deduct `salary ÷ day divisor`; hour = `salary ÷ hours/month`. Daily staff are paid worked days; hourly staff, worked hours. Partial months are prorated.
- A shift open for more than N hours is **incomplete** (not counted; request an adjustment).

## Closing
Calculate → review → **Close**. A closed payroll is immutable (API and database trigger). **Reopen** requires a reason, reverses the expense and is audited; the revision increases.

## Finance integration: `payroll_closed`
On close, `hr_payroll_expenses` (one row per employee) and an `hr_events` row are written (`consumed_at` null until the consumer processes it; `GET /api/v1/hr/events?pending=1`). On reopen: `voided_at` on the expenses and a `payroll_reopened` event (the consumer reverses).

```json
{ "event": "payroll_closed", "tenantId": "…", "payrollId": "…", "period": "2026-10", "revision": 1,
  "baseCurrency": "USD", "totalBase": "489.61", "closedAt": "ISO-8601", "closedBy": "userId",
  "expenses": [ { "employeeId": "…", "brandId": "… | null", "category": "payroll", "currency": "BRL",
                  "gross": "3380.68", "net": "2448.06", "amountBase": "676.14" } ] }
```
`amountBase` = payroll cost (earnings) in base currency; `totalBase` = sum of net pay. Employer charges are not posted automatically.
