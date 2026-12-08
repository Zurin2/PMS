# PMS Trading — API Guide (Plain-English + Flow Diagrams + Presenter Scripts)

This is the single source of truth for how every page talks to the server.
Everything below is written so a non-programmer can follow the flow, while
developers/AI agents get the exact facts they need.

> **The one-sentence version:** every page sends small messages to an
> `api/*.php` file, the server checks "are you logged in?" and "is this data
> valid?", the database enforces the real business rules (never oversell,
> never overpay), and the server answers back — or a numbered error
> the page can explain to the user.

Each section ends with a 🎤 **script** — the exact words to say when
presenting that flow, in plain language (where the data goes, what the file
does to it, and where it proceeds next).

---

## 1. The big picture — how a login turns into anything else

```mermaid
flowchart LR
    A[Login page<br/>username + password] --> B{auth.php<br/>checks password}
    B -->|wrong| A
    B -->|correct| C["Session created<br/>(a 'wristband' the browser<br/>shows on every request)"]
    C --> D[Dashboard: live counters]
    C --> E[Stock In: add products]
    C --> F[Deliveries: sell to customers]
    C --> G[Payments: collect money]
    D --> H["Every API file begins with<br/>'Are you logged in?' (401 if not)"]
    E --> H
    F --> H
    G --> H
    H --> I[(MySQL database<br/>the rule enforcer)]
```

- The browser keeps a **session** (think of it as a wristband stamped at the
  door). Lose it — logged-out, idle-out — and every request is answered
  `401 Authentication required`, and the page JS sends you back to
  `login.html` automatically.
- **The database is the last line of defense.** Even if a page bug tried
  something wrong, view/trigger/procedure rules inside MySQL reject it, and
  the server translates that rejection into a clean, human-sounding error
  (see §3).

> 🎤 **Script — the opening:** "First, the user logs in on the login page.
> The login page sends the username and password to a file called
> `auth.php`. That file checks the password against the database. If it is
> wrong, you go back to the login page. If it is correct, the server gives
> the browser a session — think of it like a wristband at an event. From
> then on, every time a page needs information — the dashboard, the items
> list, the deliveries, the payments — it knocks on its matching file inside
> the `api` folder, and the very first thing that file asks is 'are you
> wearing the wristband?'. If not, you are politely sent back to the login
> page. If yes, the file reads from or writes to our MySQL database, and the
> database itself is the final referee: it physically refuses anything that
> would oversell stock or overcharge a customer."

---

## 2. Ground rules every page and endpoint follow

| Rule | Plain meaning |
| :--- | :--- |
| Every `api/*.php` starts with `require_once __DIR__ . '/_bootstrap.php';` | Load the shared toolkit first (session check, JSON sender, error translator). |
| Every endpoint except `auth.php` login checks login first (`require_login()`) | No wristband, no service — always `401`. |
| Everything entered/returned is JSON | The page posts a JSON "form"; the server answers a JSON "receipt". |
| Dates look like `YYYY-MM-DD` | e.g. `2026-11-10`. |
| Choices are stored UPPERCASE in the database | `ACTIVE`, `SCHOOL`, `OFFICE`, `DIRECT`, `BIDDING`, `DELIVERED`, `CANCELLED`, `CASH`… |
| Lists come in pages | `{data, pagination}` with `?page=` and `?limit=`; see §5. |
| POST and PUT must send JSON | Anything else gets `415`; broken JSON gets `400 "Invalid JSON payload"`; `OPTIONS` gets `204`. |
| Money answers as plain numbers | e.g. `10460` or `1499.5` — the page adds the ₱ sign and commas. |
| Invalid input never leaks database complaints | Pages check the form first (→ `400`); database rejections come back as clear `409` messages. |

### What the status codes mean in human words

| Code | Name | Human words |
| :--- | :--- | :--- |
| 200 | OK | "Here's what you asked for." |
| 201 | Created | "Saved it — here's the new record number." |
| 204 | No content | Answer to an `OPTIONS` check: nothing to send. |
| 400 | Bad request | "The form wasn't filled in right — fix these." |
| 401 | Unauthenticated | "You aren't logged in." |
| 404 | Not found | "That record doesn't exist (or was already deleted/archived)." |
| 405 | Wrong method | "This file does not do that (e.g. PUT on payments)." |
| 409 | Conflict | "Legally can't do that — e.g. delivery would oversell, payment too big, name-already-used." (Also maps database rule rejections here.) |
| 415 | Wrong format | "Send the data as JSON." |
| 429 | Too many tries | "Five wrong passwords — wait five minutes." |
| 500 | Server error | Escapes only for genuinely unexpected problems. |

Shared toolkit in `config/db.php` (single reusable database connection) and
`api/_bootstrap.php` (`json_ok()`, `json_err()`, `require_login()`, `body()`,
`int_param()`, `str_param()`, `pagination_params()`, `json_paginated()`,
`valid_money()` (number ≥ 0 with at most 2 decimals), `like_pattern()`, `cast_row()`,
plus the error translator: database rule
rejections "45000/23000" → clean `409`).

> 🎤 **Script — the ground rules:** "All our files share one toolkit, so
> they behave the same way. Every file that is not the login file starts by
> checking the wristband. Information travels in and out as JSON — just
> structured text — and the server's answer carries a number: 200 means
> 'here is what you asked for', 201 means 'saved, here is the new record
> number', 400 means 'your form was not filled in right', 401 means 'you are
> not logged in', and 409 means 'I cannot legally do that' — for example,
> that would oversell our stock or overpay a delivery. Dates are saved as
> year-month-day, and money comes back as plain numbers that the page formats
> into pesos."

---

## 3. The life of the stock — one diagram for the whole business

```mermaid
flowchart TD
    subgraph SUPPLY["① Supplier arrives → stock_in.php"]
        S1["Log what arrived:<br/>item + quantity + date"] --> S2["Stock goes UP<br/>(every receipt is permanently kept)"]
    end
    subgraph SELL["② Customer orders → deliveries.php"]
        D1["Pick customer,<br/>items + quantities + prices"] --> D2{"Database checks:<br/>enough stock on hand?"}
        D2 -->|"Not enough"| D3["Rejected 409:<br/>'Insufficient stock on hand'<br/>— nothing half-saved"]
        D2 -->|"Enough"| D4["Delivery saved<br/>(status DELIVERED)<br/>receipt no. auto-made<br/>stock goes DOWN"]
    end
    subgraph COLLECT["③ Collecting the money → payments.php"]
        C1["Record payment:<br/>amount + method + date"] --> C2{"Database checks:<br/>not MORE than the<br/>remaining balance?"}
        C2 -->|"Too much"| C3["Rejected 409:<br/>'Payment exceeds the delivery balance'"]
        C2 -->|"OK"| C4["Payment saved,<br/>returns remaining balance"]
    end
    subgraph COUNT["④ Physical recount → adjustments.php"]
        N1["Compare counted vs<br/>system stock"] --> N2["Difference saved as an<br/>adjustment (can be negative)<br/>+ audit trail row"]
    end
    D4 --> C1
    D4 --> N1
```

**Why some deliveries can't be deleted/undone the naive way:** history is
append-only. Fixes happen as *new* records on top — a cancellation (which
restores the stock), an adjustment, or a refund-style correction — so past
records always tell the truth about what happened.

> 🎤 **Script — the story of one box of ballpens:** "Everything starts at
> the supplier. When products arrive, the owner logs them in
> `stock_in.php`: item, quantity, date. That file saves the arrival as a
> permanent receipt and the product's stock goes **up** — it never gets
> deleted, because we keep the whole story. Next, when a customer orders,
> the delivery form sends everything to `deliveries.php`. That file hands
> the order to the database, and the database's own check asks: do we
> *really* have enough on hand? If not, the whole order is refused with
> 'insufficient stock on hand' and nothing half-saves. If yes, the delivery
> is saved with a printed-style receipt number and the stock goes **down**.
> After that, money flows: payments go to `payments.php`, which checks the
> amount is never more than what is still owed. And every so often the owner
> does a physical count in `count.html`; `adjustments.php` saves the
> difference — even a shortage — and each one writes an untouchable
> audit-trail row. So stock math always ends with:
> beginning + arrivals − out + adjustments = ending."

---

## 4. The two hero workflows, step by step

### 4.1 Creating a delivery (`deliveries.php` POST) — saved all-or-nothing

```mermaid
sequenceDiagram
    actor U as User (delivery_new page)
    U->>A: POST deliveries.php<br/>{customer, date, type, items[]}
    A->>A: 1. Logged in? Form complete?<br/>PO details match the type?
    A-->>U: ❌ 400 with which field is wrong
    A->>DB: 2. Begin transactions ("all-or-nothing")
    A->>DB: 3. Make receipt no. DR-2026-0001 style<br/>(or use the one you typed — unique enforced)
    A->>DB: 4. Save delivery header + type detail (DIRECT=PO info / BIDDING=bid info)
    A->>DB: 5. Save each item line —<br/>trigger checks stock on hand first
    DB-->>A: ✅ all lines fit → commit
    DB--x A: ❌ "Insufficient stock on hand" → roll back EVERYTHING
    A-->>U: 201 {delivery_id, receipt_no} or 409 with the reason
```

Guarantees: a failed delivery leaves **zero** partial rows (no phantom
delivery, no half-deducted stock). Cancelling a DELIVERED delivery is a
dedicated status change (`PUT {status: 'CANCELLED'}`, only allowed while no
payments exist) — the stock views automatically stop counting it, so its
quantities return to available stock.

> 🎤 **Script — creating a delivery:** "When the owner presses save on the
> new-delivery form, the browser sends the whole order — the customer, the
> date, whether it is a direct order or a bidding job, and every item line
> — in one package to `deliveries.php`. That file first does the cheap
> checks itself: is the form complete, and did a direct order bring its PO
> details or a bidding order its bid reference? Anything missing bounces
> back immediately with an exact message. Then it opens an
> all-or-nothing transaction: it either generates the receipt number like
> DR-2026-0001 or takes the one typed in, saves the delivery header, saves
> the order-type details, and saves each item line — and on every single
> line, a database rule double-checks the stock. The moment any line
> doesn't fit, everything is rolled back — no half-delivery, no
> half-deducted stock. Only when every line passes does it commit and hand
> back the delivery number and receipt number, and this appears instantly
> in the Deliveries list."

### 4.2 Recording a payment (`payments.php` POST) — race-proof by design

```mermaid
sequenceDiagram
    actor U as User (payments page)
    U->>A: POST payments.php<br/>{delivery, amount, method, date}
    A->>A: Shape checks first (400s on bad form)
    A->>DB: 1. CALL sp_record_delivery_payment(...)
    DB->>DB: 2. Locks that delivery's balance row:<br/>two cashiers clicking at once now queue up
    DB->>DB: 3. Inside the lock: delivery exists?<br/>status DELIVERED? amount > 0? ≤ balance?
    DB--x DB: any NO → ROLLBACK + named reason
    DB-->>A: YES → save payment, return {payment_id, remaining_balance}
    A-->>U: 201 {payment_id, remaining_balance} or 409 with the reason
```

The stored procedure (06_procedures) is the ticket booth: only one payment
gets "in" for a given balance per instant, so double-clicks and slow-network
retries can never charge an office twice. An overpay *trigger* stays as a
backstop. `DELETE` on a payment is intentionally not offered — corrections
are new records so the money trail stays honest.

> 🎤 **Script — collecting a payment:** "When a customer pays, the money
> page sends the delivery number, the amount, the method — cash, check,
> bank transfer, or other — plus the date to `payments.php`. Our file does
> its quick form checks, then makes a single call into the database: a
> procedure called `sp_record_delivery_payment`. Inside the procedure, the
> delivery's balance row is locked first — imagine a ticket booth door that
> only lets one cashier in at a time. So even if the owner clicks save
> twice fast, or the internet echoes the same payment twice, the second one
> waits its turn — and by then it sees the balance already dropped, so an
> overpayment is refused with exactly the reason. If everything passes, the
> payment is saved and the file answers with the payment number and the new
> remaining balance in one go. And there is no delete on payments by
> design: corrections are entered as new records, so the money trail is
> always honest."

### 4.3 Deleting things that have history (items, stock-in receipts, customers, categories)

```mermaid
flowchart LR
    Q{Delete requested} -->|"never used anywhere"| H["Really removed (200 OK)"]
    Q -->|"used in real history"| ARCH["Kept, just flagged:<br/>item status becomes ARCHIVED<br/>others answer 'has records' (409)<br/>history preserved"]
    Q -->|"removing a stock-in receipt<br/>would make stock go negative"| G["Refused (409) by the<br/>stock-in delete guard"]
```

Rule of thumb: **history is never falsified.** A product that sold before
is archived, not erased; a stock-in receipt that would make today's stock go
negative by disappearing is refused outright.

> 🎤 **Script — deleting safely:** "When someone presses delete, the file
> first asks: has this thing ever been used in real history? If it was
> never used — say a brand-new item with no receipts and no sales — it is
> really removed. But if it has history, the system refuses to erase it: an
> old item simply flips to 'archived' so it stops showing up in day-to-day
> pages but its old receipts and sales still read perfectly; a customer
> with past deliveries answers 'cannot delete — has records'. And a stock-in
> receipt is only removable if removing it would not make today's stock go
> negative — the database itself refuses with a clear conflict message.
> That is how we make sure no past record can ever lie about what really
> happened."

---

## 5. Endpoint reference — what to ask, what you get

Each block: what it's for → the requests → exact response fields → 🎤 script.
All except `auth.php` require the login session.

**Lists come in pages.** Every list request accepts `?page=` (from 1) and
`?limit=` (default 20, max 100; the matrix report allows 200 or `all`) and
answers with the same envelope:

```json
{
  "data": [ ... rows ... ],
  "pagination": { "page": 1, "limit": 20, "total": 57, "total_pages": 3, "has_prev": false, "has_next": true }
}
```

`?search=` is matched with "contains" on the columns listed per endpoint
(`%` and `_` typed by the user are treated as plain characters). Dropdowns
use `?mode=options`, which answers a plain array (no envelope). Whole
numbers answer as integers and money as numbers (never strings).

### 5.1 `api/auth.php` — the door
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `POST` | `{username, password}` | `200 {user_id, username, full_name}` — session starts. Wrong password `401`; 5 failures in 5 minutes `429` |
| `GET ?action=me` | — | same fields; `401` when not logged in |
| `POST ?action=logout` | `{}` | `{ok: true}` — session destroyed |

> 🎤 **Script:** "This is the door. The login page sends the username and
> password here; `auth.php` checks the password safely against the saved
> one-way hash, and on success the browser receives the wristband session.
> Five wrong tries lock the door for five minutes. The `me` action is how
> every page double-checks 'am I still logged in?', and logout is the server
> shredding the wristband."

### 5.2 `api/categories.php` — product groupings and their code prefix
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET ?mode=options` | — | `[{category_id, name, code_prefix, description, item_count}]` |
| `GET` | `?search=` (name, prefix, description), `?page=`, `?limit=` | paged list of the same fields |
| `GET ?id=N` | — | one category |
| `POST` | `{name (1-50), code_prefix?, description? (≤255)}` | `201 {category_id, name, code_prefix, description}`. A blank prefix is made from the name's initials (`School Supplies` → `SS`, `Electronics` → `EL`, a digit is added if taken); a typed prefix is upper-cased and must be 2–10 letters/digits (`400`). Same name or prefix → `409` |
| `PUT ?id=N` | `{name, code_prefix?, description?}` | `200 {ok, category_id, name, code_prefix, description}` — prefix kept when not sent |
| `DELETE ?id=N` | — | `{ok: true}`, or `409 "Category has items"` |

> 🎤 **Script:** "Categories are the shelves of our warehouse, and each
> shelf now has a short code — SS for School Supplies, OS for Office. That
> code is the first half of every item code on that shelf. If you don't type
> one, the system makes it from the name. A shelf with products on it cannot
> be deleted."

### 5.3 `api/items.php` — the product catalog with automatic codes
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET ?action=next_code&category_id=N` | — | `{category_id, next_code}` e.g. `SS-1061` (`404` unknown category) |
| `GET ?mode=options` | optional `&status=ACTIVE` | `[{item_id, category_id, item_code, name, category, unit, unit_price, stock_on_hand, low_stock_level, status}]` |
| `GET ?id=N` | — | one item + `price_history[{price, effective_at}]` + `status_history[{old_status, new_status, changed_at}]` |
| `GET` | `?search=` (code, name, category, unit), `?category=` (id or name), `?status=`, `?low_stock=1`, `?page=`, `?limit=` | paged list from the live stock view |
| `POST` | `{category_id, item_code?, name, unit, unit_price, low_stock_level?}` | `201 {item_id, item_code}`. Leave `item_code` out (or blank) and the database fills the next `PREFIX-NNNN`; a typed code is upper-cased. Duplicate → `409` |
| `PUT ?id=N` | any of `{category_id, name, unit, unit_price, low_stock_level, status: ACTIVE\|ARCHIVED}` | `{ok: true}`; a price change writes price history, a status change writes status history. `item_code` cannot change (`400`) |
| `DELETE ?id=N` | — | `{archived: true}` when it has history, else `{ok: true}` |

How the automatic code is made: `sql/09_item_code_automation.sql` adds
`fn_next_item_code(category)` (highest `PREFIX-number` + 1) and the
`trg_item_auto_code` trigger that uses it when the code is blank. The API
locks the category row first, so two people adding items to the same
category at the same moment never get the same code.

> 🎤 **Script:** "When the owner adds a product, they no longer invent a
> code. They pick the category and the next code appears — SS-1061, then
> SS-1062. The database writes it, so it can never repeat. Archived products
> can be restored, and every price and status change is kept as history."

### 5.4 `api/stock_in.php` — the arrival log (single or cart)
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET` | `?item_id=`, `?from=`/`?to=`, `?search=` (code, name, remarks), `?page=`, `?limit=` | paged `{stock_in_id, item_id, item_code, name, unit, category, quantity, date_received, remarks}`, newest first |
| `POST` (cart) | `{date_received, remarks?, items: [{item_id, quantity, remarks?}, ...]}` | `201 {count, stock_in_ids[], items[{stock_in_id, item_id, quantity, stock_on_hand}]}` — all lines saved together or none. Same item twice → `400`; unknown item `404`; archived item `409` |
| `POST` (single) | `{item_id, quantity, date_received, remarks?}` | `201 {stock_in_id, stock_on_hand}` |
| `PUT ?id=N` | any of `{quantity, date_received, remarks}` | `{ok: true, stock_on_hand}`; `409` if the change would make a later balance negative |
| `DELETE ?id=N` | — | `{ok: true}`, or `409` if removing it would make stock negative |

> 🎤 **Script:** "When a supplier truck arrives, the owner fills a cart —
> one line per product — and presses Record Receive once. Everything is saved
> together, and the answer shows each product's new stock. Fixing a typed
> receipt is allowed only if it does not break the stock math later on."

### 5.5 `api/stock_card.php` — the digital stock card (newest first)
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET` (no item) | — | `{items: [{item_id, item_code, name, category, unit, stock_on_hand}]}` for the picker |
| `GET ?item_id=N` | optional `from`, `to` (`YYYY-MM-DD`, `from ≤ to`, else `400`), `move_type` (`IN\|OUT\|ADJ`), `search`, `page`, `limit` (default 25) | `{item: {item_id, item_code, name, category, unit, stock_on_hand}, opening_balance, closing_balance, entries: [{move_date, move_type, qty, qty_in, qty_out, balance}], pagination}` |

The running balance is worked out oldest-first (same day: IN, then OUT, then
ADJ, starting from the balance before `from`), then the list is turned around
so the **newest date is on top**. Filters only hide rows; balances stay true.

> 🎤 **Script:** "Pick a product and you see its whole life, latest first:
> every arrival, every delivery, every count, with the balance after each.
> The top line always matches today's stock."

### 5.6 `api/customers.php` — schools & offices
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET ?mode=options` | — | `[{customer_id, name, customer_type}]` |
| `GET ?id=N` | — | one customer from `v_customer_account`: subtype fields + `delivery_count, total_billed, total_paid, outstanding` + `contacts[]` |
| `GET` | `?type=SCHOOL\|OFFICE`, `?search=` (name, address, head, contact person, any phone/email), `?page=`, `?limit=` | paged list, same fields; contacts loaded only for that page |
| `POST` | `{name, address, customer_type, school_level\|office_type, head_name?\|contact_person?, contacts?: [{contact_type: MOBILE\|LANDLINE\|EMAIL, contact_value}]}` | `201 {customer_id, contacts_saved}` — repeated contacts are saved once |
| `PUT ?id=N` | same fields | `{ok: true}`; an office that has bidding orders cannot become a school (`409`) |
| `DELETE ?id=N` | — | `{ok: true}`, or `409 "Customer has deliveries"` |

> 🎤 **Script:** "One customer record, plus a school card or an office card,
> plus any phones and emails. Search finds a customer even by phone number.
> The view screen shows how much they were billed, paid, and still owe."

### 5.7 `api/deliveries.php` — the sales book (see §4.1)
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET ?mode=options` | usually `&unpaid=1` | `[{delivery_id, receipt_no, customer_id, customer_name, delivery_date, order_type, status, total_amount, total_paid, balance, payment_status}]` |
| `GET` | `?status=`, `?order_type=`, `?customer_id=`, `?from=`/`?to=`, `?unpaid=1`, `?search=` (receipt no, customer, PO no, bid ref), `?page=`, `?limit=` | paged list with PO/bid fields, money totals and `payment_status` (`PAID\|PARTIAL\|UNPAID`) |
| `GET ?id=N` | — | full record: header + `items[]` (with `line_total`) + `payments[]` + totals |
| `POST` | `{customer_id, delivery_date, order_type: DIRECT\|BIDDING, po_number+po_date \| bid_ref_no+delivery_deadline, receipt_no?, items[{item_id, quantity, unit_price}]}` | `201 {delivery_id, receipt_no, stock_updates[{item_id, item_code, name, delivered_qty, remaining_stock}]}` — the fresh stock proves the reduction. Not enough stock / bidding for a school / archived item → `409` |
| `PUT ?id=N` | `{status: "CANCELLED"}` | `{delivery_id, status}`; paid or already cancelled → `409`. Stock comes back automatically |
| `DELETE ?id=N` | — | only a cancelled, unpaid delivery (`409` otherwise) |

> 🎤 **Script:** "Saving a delivery is all-or-nothing, and the answer now
> shows, item by item, how much went out and how much is left — proof the
> warehouse was reduced by exactly the delivered amount."

### 5.8 `api/payments.php` — the collections book (see §4.2)
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET` | `?delivery_id=`, `?customer_id=`, `?method=`, `?from=`/`?to=`, `?search=` (receipt no, customer, reference, remarks), `?page=`, `?limit=` | paged `{payment_id, delivery_id, receipt_no, customer_id, customer_name, payment_date, amount, method, reference_no, remarks}` |
| `POST` | `{delivery_id, amount (> 0, max 2 decimals), payment_date, method: CASH\|CHECK\|BANK TRANSFER\|OTHER, reference_no?, remarks?}` | `201 {payment_id, remaining_balance}`; overpay / cancelled → `409`; unknown delivery `404` |

Payments are never edited or deleted, so the money trail stays complete.

> 🎤 **Script:** "A payment can never be more than what is still owed, and
> never has more than two decimal places. History can be searched by
> receipt, customer, or reference, and filtered by method and dates."

### 5.9 `api/adjustments.php` — the physical count notebook
| Ask | Body / Query | Get back |
| :--- | :--- | :--- |
| `GET ?action=balance&item_id=N&date=YYYY-MM-DD` | — | `{item_id, adjust_date, system_qty}` — the stock as of that date |
| `GET` | `?item_id=`, `?from=`/`?to=`, `?search=` (code, name, reason), `?page=`, `?limit=` | paged `{adjustment_id, item_id, item_code, name, adjust_date, system_qty, counted_qty, variance, reason}` |
| `POST` | `{item_id, counted_quantity (≥ 0), adjust_date, reason?}` | `201 {adjustment_id, system_qty, counted_qty, variance}`. Archived item `409`; a backdated count that would make a later balance negative `409` |

Counts are never edited or deleted; each one also writes an audit row.

> 🎤 **Script:** "Pick a product and a date, and the page shows what the
> system had on that date, then the difference with what you counted —
> before you save."

### 5.10 `api/dashboard.php` — the morning-glance panel
One `GET` returns:

| Group | Fields |
| :--- | :--- |
| Catalog | `active_items`, `item_count`, `low_stock_items`, `low_stock[]` (at or below their low-stock level) |
| Stock | `inventory_valuation`, `stock_on_hand_units` |
| Revenue | `revenue_total_ytd`, `revenue_this_month`, `revenue_trend` (6 months, gaps filled) |
| Collection | `collected_ytd`, `outstanding` |
| Activity | `deliveries_this_year` (delivered only), `cancelled_this_year`, `top_items[]` (90 days), `schools`, `offices` |

> 🎤 **Script:** "One bundle of numbers for the whole business. Cancelled
> orders are counted apart, so the delivery count always matches revenue."

### 5.11 `api/reports.php` — period accounting
| Ask | Get back |
| :--- | :--- |
| `GET ?report=matrix&from=&to=` + optional `search`, `category` (id or name), `page`, `limit` (or `limit=all` to print) | paged rows `{item_id, item_code, name, category, unit, beginning, in_qty, out_qty, adj, ending}` + `totals {beginning, in_qty, out_qty, adj, ending}` over **all** matching rows; `ending = beginning + in − out + adj` |
| `GET ?report=summary&from=&to=` | `{revenue, collected, deliveries_count (delivered), cancelled_count, outflow_value}` |
| `GET ?report=revenue&from=&to=` | monthly `[{ym, revenue, collected, deliveries_count (delivered), total_deliveries (all)}]`, gaps filled |

`from` and `to` are required and `from` must not be after `to` (`400`).

> 🎤 **Script:** "Reports answer 'over this period, what happened?'. The
> TOTAL line covers every matching item, even ones on other pages, and the
> Print button loads every row so the paper copy is complete."

### 5.12 `api/receipt.php` — the printable delivery receipt (not JSON!)
`GET ?id=N` in the browser (`404` unknown delivery, `401` without login).
Reads `v_delivery_detail` joined with `v_customer_account`, so the PO number
and date (direct orders) or bid reference and deadline (bidding orders),
the customer card, item table, totals, payments and balance all show — with
no PHP warnings. Opens the print dialog on load.

> 🎤 **Script:** "Print Receipt opens a finished A4 page — header, customer,
> PO or bid details, items, payments, balance — and the print dialog."

---

## 6. Front-end contract — building blocks pages must reuse

- **`js/api.js` → global `wb`** — the only way pages call the API:
  `wb.get(path, {signal})` / `wb.post(...)` / `wb.put(...)` / `wb.del(...)`.
  Paths omit `api/`. Any `401` sends the user to `login.html`. Pass an
  `AbortController` signal so a new search cancels the older one.
- **`js/ui.js` → global `UI`** —
  `shell(activePage)`, `guard()`, `esc`, `money`, `qty`, `date`, `today()`,
  `toast`, `confirm(msg, {danger, okLabel})` (always resolves — `false` on
  Escape, backdrop or ✕), `modal({title, bodyHTML, footerHTML, onClose})`
  (stacked; Escape closes only the top one; focuses the first field),
  `badge`, `debounce(fn, ms)`, `pagination(el, pagination, onChange)`
  ("Showing X–Y of Z", Prev/Next, 10/20/50 rows), `rows(r)` (reads `data`
  from a paged answer), `isAbort(err)`, `REQ` (`*`) and `OPT` ("(Optional)").
- **`css/app.css`** — the whole design system. Only four helper classes were
  added at the end: `.pagination`, `.opt-tag`, `.field-err`, `.cart-summary`.

> 🎤 **Script — the plumbing:** "Every page shares one request helper and
> one UI toolkit, so they all page, search and show errors the same way."

---

## 7. Testing

- `scripts/smoke.ps1` — PowerShell live check (about 100 checks).
- `postman/PMS_API_Collection.json` + `postman/PMS_Local_Environment.json` —
  Postman collection (11 folders). Step-by-step guide: `POSTMAN_TUTORIAL.md`.
- `node scripts/postman_run.js` — runs the same collection without Postman.
