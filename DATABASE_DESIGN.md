# PMS Trading — Database Blueprint (Plain Words)

This document explains how the PMS Trading database is built, using nothing
but everyday words. It is a plain-words companion to `API_SPEC.md` (how the
pages talk to the server) and `CODE_FLOW.md` (how the code walks through each
process) — read this one if you want the *what*, not the *how*.

The database is two things at once:

1. **The company's memory.** Every product, every customer, every delivery,
   every payment since day one — and every price the company ever charged.
2. **The strictest rule-enforcer.** It refuses to oversell stock, refuses an
   overpayment, refuses a reused receipt number, and writes down everything
   that happens. Even if a page had a bug and asked for something illegal,
   the database itself says no.

---

## 1. Words we'll use

| Word | What it means here |
| :--- | :--- |
| **table** | One page of the company's filing cabinet — a place that holds one kind of thing (products, customers, deliveries). |
| **column** | One detail on that page — a name, a date, a quantity. |
| **id** | A number stamped on each record so other tables can point at that exact record without copying all its details. |
| **view** | An answer the database computes on the spot, fresh, every time someone asks — never a stored number. |
| **trigger** | An automatic referee living inside the database. The instant a rule would be broken (or something worth remembering happens), it blows the whistle. |
| **procedure** | A saved recipe behind a ticket booth: one cashier at a time, checks passed *inside* the booth, then the paper is stamped. |
| **link** | How one table points at another — a delivery is linked to its customer, a stock-in line is linked to its product. |
| **unique** | "Nobody else may have this" — two records can never share that exact code or number. |
| **backup** | A saved copy of the whole memory, taken regularly so nothing can ever be truly lost. |

---

## 2. The big map

The filing cabinet has **16 tables**, grouped into six departments. Fifteen
of them are built by the first setup script; the sixteenth — the audit diary
— is built together with the referees (see §5).

```mermaid
flowchart LR
    CAT["CATALOG — category, item, item_price_history"]
    STK["STOCK — stock_in, stock_adjustment, item_stock_audit"]
    PPL["PEOPLE — customer + school / office cards + customer_contact"]
    SAL["SALES — delivery + direct / bidding cards + delivery_item"]
    MON["MONEY — payment"]
    STF["STAFF — user_account (one account only)"]
    CAT -->|"products receive stock"| STK
    CAT -->|"products get sold"| SAL
    PPL -->|"who bought"| SAL
    SAL -->|"what was sold"| MON
    STF -.->|"watches over everything"| CAT
```

### Catalog — what the company sells

- **`category`** — a short list of product families (e.g. bond paper,
  ink). Just the name, and each family name must be unique.
- **`item`** — one card per product: its code (unique), its name, the unit
  (piece / ream / box), a price that may not be negative, a "warn me when
  stock falls below this" floor, and a status of ACTIVE or ARCHIVED.
- **`item_price_history`** — a price diary. Every price the product has ever
  carried, with the exact moment each price started. Written automatically by
  two referees — no one types it by hand.

### Stock — every physical arrival, recount, and correction

- **`stock_in`** — one line per arrival: which product, how many (always
  more than zero), the date received, and an optional short note. Arrival
  lines are kept forever.
- **`stock_adjustment`** — one line per physical recount: what the diary said
  we had, what we actually counted, and why. The truth wins — the difference
  is what gets applied.
- **`item_stock_audit`** — the untouchable running log: every stock change,
  in order, with the running balance after each change. Once written, never
  erased.

### People — who buys

- **`customer`** — the main card: name, address, and whether it is a SCHOOL
  or an OFFICE. No two same-named customers at the same address.
- **`school` / `office`** — two *detail cards* (explained in §3): the one
  extra card a school or an office customer carries.
- **`customer_contact`** — the phone/email cards: any mix of MOBILE,
  LANDLINE, and EMAIL values, as many as the customer has.

### Sales — what was delivered to whom

- **`delivery`** — the delivery receipt itself: a receipt number (unique,
  never reused), which customer, which date, DIRECT or BIDDING, and whether
  it stands DELIVERED or was CANCELLED.
- **`direct_delivery` / `bidding_delivery`** — two more detail cards,
  same pattern as school/office: a direct sale carries a purchase-order
  number and date; a won bid carries its bid reference and delivery deadline.
- **`delivery_item`** — the lines of the receipt: which products, how many
  of each, and at what price. Only truly delivered lines count against stock.

### Money — what was collected

- **`payment`** — one line per collection: against which delivery, how much,
  which day, how (CASH / CHECK / BANK TRANSFER / OTHER), an optional
  reference number, and an optional note. It may never be zero or negative,
  and it may never exceed what the delivery still owes.

### Staff — who runs the system

- **`user_account`** — exactly **one** account: the owner's username
  (unique), a scrambled password (never the readable word), and the full
  name. From day one it was built as a single-key office, not a shared one.

---

## 3. The customer pattern — the detail cards

All customers share one main card. But a school has facts an office doesn't
(what school level?), and an office has facts a school doesn't (government
or private?). Instead of stuffing both kinds of facts into one confusing
card, the design does this:

- **One main card** for the customer: name, address, SCHOOL or OFFICE.
- **One connected detail card** — a school card or an office card, but never
  both, and the referee checks nothing extra was asked of the wrong kind.
- **Any number of contact cards**: mobile, landline, email — one card each.

```mermaid
flowchart TD
    C["customer — main card<br/>name, address, SCHOOL or OFFICE"]
    C -->|"linked by id"| S["school card<br/>level, head of school name"]
    C -->|"linked by id"| O["office card<br/>GOVERNMENT or PRIVATE, contact person"]
    C -->|"one card per contact"| K["customer_contact<br/>MOBILE / LANDLINE / EMAIL"]
```

Why this is good: the main customer card always looks the same to the rest
of the system, so deliveries, payments, and reports never have to care
whether someone is a school or an office. The messy details live on the
extra cards, out of the way.

The same pattern repeats in the Sales department: the delivery is the main
card, and `direct_delivery` / `bidding_delivery` are its two possible detail
cards.

---

## 4. Stock is never a stored number

The most important decision in the whole design: **the system never keeps a
"we have 34 units" number anywhere.** Like a shop counter that adds every
arrival and subtracts every sale *each time somebody asks*, the current
stock is always computed fresh from a complete history. You can't walk past
the counter and quietly forget to ring something up.

The three views are the counter in action:

- **`v_stock_movement` — the diary of every change.** Every arrival line
  (the counter adds), every line of every still-standing delivery (the
  counter subtracts), and every recount correction (the counter nudges up or
  down by the true difference: counted minus what the diary said).
- **`v_item_stock` — the shelf counter.** One line per product with
  everything handy: code, name, family, unit, price, the low-stock floor —
  and `stock_on_hand`, which is simply:

> **stock_on_hand = all arrivals − everything sold on delivered orders + recount corrections**
> (a product never seen yet simply answers 0 — never an error)

- **`v_delivery_balance` — who still owes what.** For each delivery:
  the total (quantity × price on each line, added up), what has been
  paid so far, and the remaining **balance = total − paid**.

```mermaid
flowchart LR
    D["v_stock_movement<br/>the diary of every change<br/>IN lines, OUT lines, ADJ lines"]
    D -->|"add it all up per product"| C["v_item_stock — the shelf counter<br/>stock_on_hand computed fresh"]
    C -->|"counter falls below the floor"| W["Low-stock warnings<br/>the dashboard flags it"]
    D -->|"delivery's total minus payments"| B["v_delivery_balance<br/>who still owes what"]
```

Cancelled deliveries disappear from the math **automatically**: the diary
only subtracts lines from deliveries that still stand, so a cancelled order
simply stops counting — and the returned goods also get their own diary
entry, written by a referee (see §5). There is no second place that could
hold a stale number, because there is no second place at all.

---

## 5. The 10 automatic referees (triggers)

Ten referees live inside the database. Four referee to **refuse**: they blow
the whistle before anything wrong is written. Six referee to **remember**:
they write to the diaries. Nobody has to remember the rules — the database
does.

### The 4 refuse-referees

| Referee | Plain-word rule |
| :--- | :--- |
| `trg_di_stock_check` | Before a sale line is written down: is there really enough on the shelf? If not — whistle, "insufficient stock on hand", nothing saved. |
| `trg_si_delete_guard` | Before an arrival line is removed: would the shelf go negative without it? If yes — refuse. (Sharpened on 2026-11-07: the comparison is now computed in a way that lets the referee refuse cleanly, instead of tripping over into a confusing machine error.) |
| `trg_bd_office_only` | Bidding deliveries are for OFFICE customers only. A school customer must not have its details on a bid. Whistle. |
| `trg_payment_no_overpay` | A payment bigger than what the delivery still owes? Whistle: "payment exceeds the delivery balance". |

### The 6 diary-writer referees

| Referee | Writes what, where |
| :--- | :--- |
| `trg_item_price_ins` | New product added → its starting price goes straight into the **price diary**. |
| `trg_item_price_log` | A product's price changes → the new price goes into the **price diary** with the moment it started. Old prices stay. |
| `trg_si_audit` | Goods arrived → one **audit diary** line: the product, the quantity, and the new running balance. |
| `trg_di_audit` | Goods actually delivered → one **audit diary** line: the quantity gone out and the new running balance. |
| `trg_delivery_cancel_audit` | Delivery cancelled → the goods are back on the shelf, and one **audit diary** line per product records the return. |
| `trg_sa_audit` | Physical recount finished → one **audit diary** line: the true difference between counted and recorded, and the new running balance. |

Four refusals + six diary writes = ten referees. The audit diary is write
only — like an untouchable diary, a page is added each time and no page is
ever torn out.

---

## 6. The ticket booth (the procedure)

Collecting a payment runs behind a ticket window: `sp_record_delivery_payment`.
It is a fixed recipe — nobody can collect a payment without going through
this booth, and the booth serves one customer at a time.

What the cashier actually does:

```mermaid
flowchart TD
    A["Payment request enters the booth"] --> B["The delivery's balance line is held<br/>so nothing else can change it mid-check"]
    B --> C["Re-checks — inside the booth:<br/>delivery exists? still DELIVERED?<br/>amount above zero? not above balance?"]
    C -->|"any check fails"| E["Money refused,<br/>nothing saved"]
    C -->|"all pass"| F["Payment stamped in,<br/>booth answers: new remaining balance"]
```

Why a double-click can't collect twice: if a nervous cashier clicks twice,
the first click enters the booth and the second click waits outside. When
the second one finally enters, the balance it sees is already smaller — and
if that remaining amount can't cover the full amount again, the booth simply
refuses it. Each check runs again, from scratch, inside the booth. The whole
payment is also all-or-nothing: either the money is stamped in and everything
answers, or nothing at all happened.

---

## 7. Built-in quality checks in the tables themselves

Some quality checks don't need referees at all — they are part of how the
tables were built. Examples straight from the design:

- **Product codes are unique.** You can never have two items with the same
  code. Same for two same-named items with the same unit — they'd be one
  product, not two.
- **Delivery receipt numbers are unique.** A receipt number used once is
  used forever — a receipt can never be recycled by a different sale.
- **Customer names + addresses and usernames are unique.** No accidental
  duplicate customers; exactly one owner login.
- **Quantities must be more than zero** on arrivals, on sale lines, and on
  payments. You can't receive nothing-and-a-half, sell zero, or "collect" a
  payment of nothing.
- **Prices and amounts may not be negative.** Nobody can record a sale below
  cost or a payment that lowers a bill.
- **Counted quantities may go negative, on purpose.** During a physical
  recount, counting *fewer* than the diary claims is a legitimate result, so
  the correction honestly records the shortfall instead of hiding it.
- **The owner's password is stored scrambled** — the readable word is never
  written down.

What these prevent in practice: typo'd duplicate products, recycled receipt
numbers, zero or backwards quantities, and silently negative stock. Boring
rules — but they mean the memory stays trustworthy.

---

## 8. Why nothing is truly deleted

Old records are never thrown away, because a filing cabinet that forgets is
not a memory. Two patterns keep history safe:

- **Archive instead of delete.** A product that stops being sold is not
  erased — its status is switched to ARCHIVED, so it disappears from the
  selling pages but its whole past (arrivals, sales, prices) stays readable.
- **Deletes are refused while records exist.** Try to remove a product that
  has arrivals or sale lines, a customer that has deliveries, or a delivery
  that has payments — the database refuses the deletion. Those links are
  exactly what keep receipts, price diaries, and account balances intact
  years later.

The escape hatches are honest ones: cancelling a delivery (status flips to
CANCELLED, goods return, diary records it) and, for the two detail-card
families, the detail and contact cards simply follow their main card. The
untouchable audit diary is never touched by any of this — it only ever grows.

---

## 9. Install order

The database is set up by running seven files, in this exact order — earlier
steps build the shelves later steps fill:

| Order | File | Its one-line role |
| :--- | :--- | :--- |
| 1st | `sql/01_schema.sql` | Builds the filing cabinet: all 15 main tables with their built-in rules. |
| 2nd | `sql/02_views.sql` | Installs the three on-demand calculators: the movement diary, the shelf counter, the who-owes list. |
| 3rd | `sql/03_triggers.sql` | Hires the 10 referees and builds the untouchable audit diary table. |
| 4th | `sql/04_seed.sql` | Fills the empty shelves: the starting product families and products. |
| 5th | `sql/05_reports.sql` | Adds the ready-made report answers the dashboard asks for. |
| 6th | `sql/06_procedures.sql` | Installs the payment ticket booth. |
| 7th *(optional)* | `sql/07_sample_data.sql` | Fills everything with pretend data for practice or demonstrations. |

---

## 10. If you remember only 5 things

| # | The thing | In one line |
| :--- | :--- | :--- |
| 1 | **Stock is computed, not stored.** | A shop counter adds arrivals and subtracts sales every time someone asks — there is no storable "current stock" number anywhere. |
| 2 | **Detail cards.** | One main card per customer (and per delivery); school, office, direct, and bidding facts live on extra cards linked by id. |
| 3 | **10 referees.** | 4 refuse what's illegal (no overselling, no overpaying, offices-only bids, no bad deletes); 6 write the diaries. |
| 4 | **The ticket booth.** | Payments are collected through one fixed recipe — one at a time, re-checked inside, impossible to double-collect. |
| 5 | **The untouchable diary.** | Every stock change is written down forever with its running balance — the memory the counter reads is the memory itself. |

And one habit that protects all five: take a **backup**.
