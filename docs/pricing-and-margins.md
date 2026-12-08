# Pricing, quotes and margins: brainstorm notes

Status: the Pricing section ("Agreed design: Pricing section" below) is built (2026-10-31). The **quote sheet with payments** (next section) is agreed with the consultant (2026-12-08) and is being built in three steps: **step 1 (sheet, INR-first prices, client currency, Show in USD, Download Excel) is built (2026-12-08)**; **step 2 (vendor payments: Paid column, split payments, Paid from accounts, actual-cost lines, linking existing expenses) is built (2026-12-08)**; step 3 (client payments) is not built yet. Existing courier lines were left on "agreed price"; only new courier lines default to actual cost; it supersedes the built Pricing section where they differ.

## Agreed design: quote sheet with payments (2026-12-08, step 1 built)

Goal: an Excel-like experience. One sheet per project holds every quote line with what the client is charged, what was agreed with the vendor, what has been paid, and what the consultant earns, all in one view, with no jumping between screens.

### Project flow

1. Create the project (client, name, delivery date).
2. Plan costs: add lines with vendor/designer, item, quantity and the **agreed vendor price in INR**.
3. Set the **client price in INR**, now or later. A line without a client price shows "client price not set": it is left out of "You earn", and the overview says e.g. "4 of 6 lines priced". (Today a missing client price counts as 0 and shows a loss; fix this.)
4. Do the work: tasks and milestones track progress only.
5. Pay vendors against lines (in parts, several lines per transfer).
6. Unplanned costs not tied to a line stay ordinary expenses.
7. Receive lump-sum payments from the client.
8. Close: everything paid and received.

### The sheet (desktop)

- "List | Sheet" switch in the project's Quote view; the sheet edits in place (Tab / Enter move between cells, saves on leaving a cell, empty row at the bottom adds a line, dropdowns in cells for vendor and item, totals row, sort by column).
- Column groups: **Client pays you** (quoted ₹, client currency) · **Agreed with vendor** (₹) · **Paid to vendor** (paid ₹ with progress bar, left ₹) · **You earn** (₹ and %).
- Calculated cells look different (grey) from typed cells.
- **Download .xlsx** of the sheet (lines, prices, payments, totals). Paste from Excel is deferred.

### Phone

- Lines as cards showing "✓ paid", "₹X left" or "₹X over"; tap to open: client / vendor / earn, progress bar, the line's payments, "+ Add payment".
- Totals at the bottom (agreed · paid · left).

### Client price: INR first

- The consultant types only the **quoted price in INR**. The client-currency amount is calculated: ₹ ÷ the project's locked rate, **rounded to whole units** (SAR 809.96 → SAR 810).
- **One client currency per project** (set on the project, e.g. "Client pays in: SAR"). For an INR client the currency column hides.
- **You earn = quoted ₹ − agreed vendor ₹.** Exchange rates no longer move the margin.
- The consulting fee is also entered in INR, with its client-currency value shown.
- Updating the locked rate changes the client-currency figures, not the INR ones; warn before updating the rate on a project that already has client payments.
- **USD total:** a "Show in USD" button, always visible next to the sheet totals, shows the total quoted converted to USD ("≈ USD 1,004") with a USD rate locked on the project like other rates. Hidden when the client currency is already USD.
- Existing lines entered the old way (client rate in a foreign currency) are **not converted** in the database. The sheet shows their INR quote worked out from the saved price at the locked rate; editing such a line switches it to the INR-first way. The consultant will re-enter the current project as a fresh project.

### Paying vendors

- A **payment (transfer)** = date, total amount, **paid to** (vendor/designer/shipper), **paid from** (account), optional note.
- A transfer is split across one or more lines. **"Pay <vendor>"** lists that vendor's unpaid lines with what is left on each, pre-filled and editable; "+ Add payment" on a line is a transfer covering just that line.
- The transfer is stored once, so it appears as one expense matching the bank statement; lines see their share.
- "Paid to" defaults to the line's vendor; it can be any partner (or typed new), which is how courier lines are paid to several shippers.
- **Paid from**: a short account list managed in Settings, starting with **Me** and **Sakshi**, plus free text; remembers the last one used. Applies to all expenses (and can filter the Expenses page).
- Line states: **✓ paid** (paid = agreed), **₹X left**, **₹X over** (red; pointed out, does not change "You earn").
- Payments are expenses (category from the line's item type, e.g. Designing → Designer fees), so the Expenses page and yearly totals keep working.
- **Linking an existing expense later**: an expense recorded first on the Expenses page (or through the chat connector below) can be linked to quote lines afterwards, with the same split as a payment. Two ways in: an optional "For quote line" field on the expense form (one line or split across several; same project only, same vendor's lines first), and "Link an existing expense" on a line (lists the project's unlinked expenses, same vendor first). Unlink or re-split at any time. Unlinked expenses still count as spending but not against any line; the Quote view notes "N expenses for this project aren't linked to a quote line".

### Actual-cost lines (courier and similar)

- A line can be **"Agreed price"** (normal) or **"Actual cost"**. The Courier & transportation item type defaults to actual cost.
- Actual-cost lines have no agreed vendor price; **You earn = client price − total paid** (to any number of shippers), updating with each payment.
- Until the line is marked **done**, its earning shows as "₹X so far" and the project total notes "includes 1 line still being paid".

### Client payments

- The client pays **lump sums**, not per line. A "Received from client" list under the sheet: date, amount **in the client currency**, optional note, received in (account).
- Valued in INR at the project's locked rate (no "₹ actually credited" field; kept simple).
- **Client owes** = quoted total in client currency − received, shown under the sheet and on the project's **Pricing overview card** ("client owes SAR 1,766", or "✓ client paid in full").
- Money position: received − paid out = in hand.

### Tasks

- Tasks only track work. Remove the "Task (optional)" field from the expense form and the "₹ spent" under tasks. **Existing task links on expenses stay stored but are hidden.** No links from tasks to quote lines.

### Data model sketch

- `projects`: client currency; USD rate locked like other rates (`project_fx_rates`).
- `pricing_lines`: client price in INR (nullable = not set), cost basis (`agreed` | `actual`), done flag for actual-cost lines; agreed vendor price nullable for actual-cost lines.
- `expenses`: `paid_from` (text); payments split via `expense_allocations (expense_id, pricing_line_id, amount)`.
- `client_payments`: project, date, amount, currency, note, received in.
- `payment_accounts`: user's list (Me, Sakshi).

## Later ideas (agreed to revisit, not scheduled)

### Recording expenses from Claude chat (MCP connector)

Discussed 2026-12-08; to build after steps 2 and 3.

- The consultant tells Claude the day's expenses in chat (e.g. "Paid Jayita ₹10,000 from Sakshi's account for the Abaya designs, and ₹350 for an auto to the market"). Claude records them as ordinary expenses on the Expenses page, unlinked; the consultant links them to quote lines later in the app (see "Linking an existing expense later").
- A remote MCP endpoint inside the Threadline Next.js app on Vercel (no extra hosting, free tier). Added in Claude as a custom connector.
- Sign-in with OAuth as the consultant; the connector writes with the user's own session so RLS still applies. Never the service-role key.
- Tools, kept short: list projects, vendors/designers, categories and payment accounts; add an expense; list recent expenses to check what was recorded. Maybe later: link an expense to a quote line.
- No delete tools; nothing beyond what the user can see in the app.
- Claude reads each expense back (amount, project, paid to, paid from) before saving.
- Unknown vendor names: ask whether to add them, never guess.

### Several print names on one line

- A Designing line with a lump sum covering several prints (e.g. Jayita: Cord, Cord Inner dress, Ambre, Organza for ₹25,000). For now the names are typed together in the one print-name field. Later: names as tags, Qty from the count, one Excel row per name with the price once.

## Decisions so far (from the consultant)

- Keep it simple. No markup percentages.
- Track the **price quoted to the client** for each service against the **actual cost paid** to the provider (vendor, designer, printer, shipper…).
- The consultant charges a **separate coordination / consulting fee**, and also keeps **some margin on the services** they coordinate (quoted price minus actual cost).
- Quotes are per unit:
  - **Fabric**: per metre, with a free-text fabric name (silk, velvet, georgette…). No predefined list.
  - **Design**: per design.
  - **Printing**: per metre.
  - **Courier**: tracked too (unit to be decided).
- Quoted vs actual should later connect to the expenses already recorded in the app.

## Agreed design: Pricing section (built 2026-10-31, being replaced by the quote sheet above)

A separate **Pricing** section on each project comparing the price quoted to the client with the price agreed with the vendor. Not linked to Expenses; no payment tracking; private to the consultant.

**Item types** (user list with defaults; new types can be added and managed in Settings):

| Type | Default unit | Detail |
|---|---|---|
| Fabric cost | metre | fabric name, free text (suggests earlier names) |
| Designing | design | – |
| Sampling | product's unit | product dropdown |
| Production | product's unit | product dropdown |
| Courier | flat or per shipment | – |

- **Products** (shared by Sampling and Production; user list, add/rename/remove): Fabric printing (metre), Cap (piece), Jacket (piece), Bag (piece), Tapestry (piece).
- **Units editable on every line** (decided case by case): metre, piece, design, shipment, set, kg, flat.

**Line:** item type · detail · quantity + unit · vendor price per unit (always INR) · client price per unit (any currency, per line; defaults to the last currency used on the project) · optional vendor/designer.

**Currencies:**
- Pinned first: INR, USD, SAR; then AED, EUR, GBP, SEK; then the rest.
- Rates **locked per project per currency** when first used ("1 SAR = ₹22.40 · locked 31 Oct"); "Update to today's rate" button; manual rate override.
- "At today's rates your margin would be …" comparison.
- Source: ExchangeRate-API open access (free, daily, includes SAR/AED; requires a "Rates by ExchangeRate-API" credit), with a backup free daily source; fall back to the last saved rate. (Frankfurter/ECB was rejected: no SAR or AED.)
- Every line shows both currencies; a two-way converter (any currency ↔ INR) at the top of the section.

**Consulting fee:** an amount in the client's currency.

**Summary:** quoted to client per currency + INR total · vendor total (INR) · margin on services (INR + %) · consulting fee · total earned (INR + %). Each line shows margin amount and %.

## Earlier direction: simplest version (2026-10-28)

Feedback: the linking / instalments / splits workflow felt too complicated. In most cases the vendor's quoted price is exactly what gets paid. So:

- One **Costing** table per project. A line = type (Fabric, Printing, Design, Courier, Other), name (free text for fabric, with suggestions from earlier names), quantity, **vendor rate**, **client rate**, optional vendor/designer. Margin shows as soon as both rates are typed.
- **"Mark paid"** (one tap) = paid exactly the vendor's quoted total. **"Paid a different amount"** for exceptions (and part payments, rarely needed).
- Marking paid **creates the expense automatically** (project, category, payee, amount), so vendor pages and the Expenses overview stay in sync with no double entry. (To confirm with the consultant.)
- Dropped: manual expense-to-line linking, lump-sum splitting, "fully paid" tick, separate planned/confirmed margins. One margin per line: vendor-rate based until paid, then actual paid.
- Consulting fee: one line per project, added to total earnings.
- Other spending not in the costing stays in Expenses as today.
- Open: auto-create expense OK? Courier per shipment or flat? Consulting fee always fixed?

The sections below are earlier iterations, kept for reference.

## Earlier iteration (simplified)

Each project gets a small **Quote** list. A line is: what it is, how many units, and the rate quoted to the client per unit.

| Line | Qty | Quoted rate | Quoted to client | Paid to provider | Margin |
|---|---|---|---|---|---|
| Fabric · Silk georgette | 40 m | ₹1,150/m | ₹46,000 | ₹37,381 | ₹8,619 |
| Printing | 40 m | ₹600/m | ₹24,000 | ₹22,500 | ₹1,500 |
| Designs | 3 designs | ₹5,000 | ₹15,000 | ₹12,000 | ₹3,000 |
| Courier | 2 shipments | ₹750 | ₹1,500 | ₹800 | ₹700 |
| Consulting fee | | | ₹15,000 | | ₹15,000 |

- "Paid to provider" is the sum of the project's expenses linked to that line.
- Margin = quoted to client − paid to provider. The consulting fee is shown separately and added to total earnings.
- Line types map onto the existing expense categories, each with a unit (Fabric purchase → metre, Printing & manufacturing → metre, Designer fees → design, Courier & shipping → shipment or flat).
- Fabric names are free text, with suggestions from names used before.

Open questions are tracked in the conversation; see "Questions" below.

### Two rates per line: vendor rate and client rate

How the consultant plans: ask the vendor for their rate (e.g. printing ₹500/m), then quote the client their own rate (₹600/m). So each quote line holds **both rates**:

| | Per unit | Total (× qty) | Source |
|---|---|---|---|
| Vendor's rate | ₹500/m | ₹20,000 | typed while planning |
| Client rate | ₹600/m | ₹24,000 | typed while planning |
| Paid | (derived) | ₹22,500 | sum of linked expenses |

- Planned margin = client total − vendor total (visible before any payment).
- Actual margin = client total − paid.
- Paid vs agreed shows if the vendor charged more or less than quoted.
- Expenses *are* the actuals; they link to the quote line (no separate "actual" record).
- A line can name its vendor/designer so "Record payment" pre-fills the payee.
- "Fully paid" can be suggested automatically when paid ≥ agreed vendor total; until then the summary uses the planned margin for that line.
- Lump-sum splits pre-fill from the vendor's agreed totals.
- Project summary: quoted to client · agreed with vendors · paid so far · planned margin · actual margin · consulting fee · total earnings.
- Client-facing views show client rates only.

### Instalments and lump-sum payments

One concept covers every case: a **payment (expense) can be linked to one quote line, split across several, or not linked yet**. Each quote line's "paid to provider" is the sum of the amounts linked to it.

- **Instalments for one line** (advance + balance): each instalment is its own expense linked to the same line; the line lists them and shows "paid so far".
- **Fully paid tick per line**: until ticked, the line shows "paid so far" in grey and claims no margin; once ticked, the margin is final. The project summary shows *confirmed margin* (fully paid lines) and *pending* separately, so partial payments never inflate the margin.
- **One lump sum covering several lines** (e.g. one payment to a fabric supplier for silk and velvet): "Split across quote lines" when recording the payment, pre-filled in proportion to the quoted amounts, editable, and it must add up to the payment total ("left to allocate ₹0") before saving. The payment stays a single expense on vendor pages and in the Expenses overview; only quote lines see the split.
- **Payments before the quote exists**: recorded as normal expenses, shown under "Not in quote yet", linked or split later.
- Likely data model: `quote_lines` per project, existing `expenses` unchanged as payments, plus `expense_allocations (expense_id, quote_line_id, amount)`; a single-line link is one allocation of the full amount.
- Open: confirmed vs pending margin OK? Pre-filled proportional split OK? Payments spanning two projects (suggested: record two separate payments).

## Earlier, fuller strategy (parked, for later phases)

The first proposal, kept for reference:

- **Three numbers per item**: estimated cost (what you expect to pay), client price (estimated cost + markup, or typed directly), actual cost (sum of linked expenses). Derived: planned margin, actual margin, over-budget flag.
- **Fee line with no cost**: fixed amount or a percentage of total item cost.
- **Default markups per category** in Settings, overridable per line. (Rejected for now: the consultant does not use markup.)
- **Build quote from stages**: one line per stage, pre-filled with the stage's vendor or designer.
- **Auto-linking**: when adding an expense, suggest the quote line by stage, payee and category; unlinked expenses show as "Unquoted costs" and reduce margin.
- **Privacy**: anything client-facing shows client prices only, never costs or margins.
- **Where it shows**: a "Quote & margin" section on the project page; an optional "Quote line" field on the expense form; a cross-project profitability view in the Expenses overview.
- **Phases**:
  1. Quote lines + margin tracking (core).
  2. Client-facing quote (PDF / share link, itemised or single total, approval date).
  3. Client payments / advances received, outstanding balance, cross-project profitability.
- **Complexity to avoid**: one editable quote per project (no versions); tax-exclusive amounts, with GST only on a client-facing quote if needed; several expenses (advance + balance) can link to one line.
