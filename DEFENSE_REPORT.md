# PMS Defense Report

PMS Inventory Tracking & Delivery Monitoring System: PHP, HTML/CSS/JavaScript, MySQL (`pms_inventory`).

## How this report was checked

Everything was run on a temporary copy of the app and a temporary MariaDB 10.4.32 server (XAMPP's version). Your real database and files were not changed.

| Check | Result |
|---|---|
| All 36 routes below | Each one was called and responded correctly |
| Three paths not reached | A successful category delete, a successful stock-in delete, and an item hard delete. The blocked or archive version of each was tested. |
| Proposed views and triggers | Load without errors and enforce their rules |
| PHP snippets in Phase 2 | Applied to the copy. 13 GET responses matched the originals, apart from the new fields the views add. |

## Fix these before the defense

| # | Problem | Where | What to do |
|---|---|---|---|
| 1 | **Two database systems want port 3306.** XAMPP's MariaDB is the one PMS needs. A separate MySQL 8 Windows service, `MySQL80-1`, uses the same port and is set to start automatically, so it can take the port back after a restart. When it holds the port, the app's `root` login is refused. | `config/db.php:10-11`, Windows service `MySQL80-1` | Before a demo, confirm XAMPP's MySQL shows green. If it won't start, stop `MySQL80-1` from an Administrator terminal, then start MySQL in XAMPP. |
| 2 | **Sample deliveries can fail on a fresh import to MariaDB 10.4.** This computer's `pms_inventory` already has its delivery lines, so it only matters if you re-import or set up another computer. In a test import, all 9 `delivery_item` inserts fail with error 1442, so deliveries show ₱0 and payments are rejected. The insert reads `item`, while `trg_di_stock_check` locks `item` with `FOR UPDATE`. Deliveries created through the app are not affected. | `sql/07_sample_data.sql:102`, `sql/03_triggers.sql:38` | Run `DROP TRIGGER trg_di_stock_check;`, import `07_sample_data.sql`, then re-import `03_triggers.sql`. If deliveries were already created by a failed import, re-import from a clean database. |
| 3 | **Importing with the wrong collation breaks 3 routes.** `stock_card`, `dashboard` and `report=matrix` return 500 if the views were created with `utf8mb4_general_ci`, because the app connects with `utf8mb4_unicode_ci`. | `sql/02_views.sql`, `config/db.php:15` | Add `SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;` right after `USE pms_inventory;` in `02_views.sql`, then re-import it. |
| 4 | **Deleting a stock-in leaves no audit row.** `item_stock_audit` records every other stock movement. | `sql/03_triggers.sql`, `api/stock_in.php:104` | Be ready to explain it, or add an `AFTER DELETE` audit trigger. It needs a new `change_type` value. |
| 5 | **`API_SPEC.md` is out of date in three places.** Logout is `POST`, not `GET`. Deleting a delivery requires cancelling it first. `revenue_trend` returns `{month, label, total, deliveries}` and `top_items` returns `{item_code, name, category, unit, out_qty}`. | `API_SPEC.md:22,59,73-74` | Update the spec so it matches what you demonstrate. |
| 6 | **Cancelled deliveries are counted inconsistently.** `deliveries_this_year` and `deliveries_count` include them, but revenue excludes them. | `api/dashboard.php:52`, `api/reports.php:92,146` | Decide which is correct, or label the number "all deliveries, including cancelled". |

---

# Phase 1: Architecture and API

## 1.1 System flow

```text
HTML page + js/<page>.js          what the user sees and clicks
        |  wb.get / post / put / del  (js/api.js, using fetch)
        v  JSON + PMS_SESSION cookie
api/<resource>.php                checks method, login and input
        |  api/_bootstrap.php     shared JSON replies and error handling
        |  config/db.php          one PDO connection, prepared statements
        v
MySQL pms_inventory               tables, views, triggers, procedure
        |  rows, or a trigger error (SIGNAL 45000)
        v
JSON reply -> JavaScript redraws the table or shows a toast
```

Example, creating a delivery:

1. `js/delivery_new.js` sends the form as JSON to `api/deliveries.php`.
2. PHP validates the input and starts a transaction.
3. PHP inserts into `delivery`, then `direct_delivery` or `bidding_delivery`, then `delivery_item`.
4. `trg_di_stock_check` runs before each line. If stock is too low, it raises `SIGNAL 45000`.
5. PHP rolls back, and the handler in `_bootstrap.php` returns HTTP 409 with the trigger's message.

Stock is never stored in a column. `v_stock_movement` combines stock-in, deliveries and adjustments, and `v_item_stock` adds them up.

## 1.2 Rules that apply to every route

- **Login:** every route except login and logout needs the session cookie, otherwise it returns `401`. `auth.php?action=me` also returns `401` when not logged in.
- **POST must be JSON:** form-data or urlencoded POST returns `415 {"error":"Requests must be sent as JSON"}` (`_bootstrap.php:18`). This is the CSRF protection, so no route accepts form-data.
- **Errors** always look like `{"error":"message"}`.

| Code | Meaning |
|---|---|
| 200 / 201 | Success / created |
| 400 | Invalid input |
| 401 | Not logged in, or wrong password |
| 404 | Record not found |
| 405 | Wrong HTTP method |
| 409 | Duplicate, record in use, or a trigger rule was broken |
| 415 | POST was not JSON |
| 429 | 5 failed logins, locked for 5 minutes |
| 500 | Server error (details go to the PHP error log) |

## 1.3 Endpoint inventory

All paths are under `api/`. "Query" means URL parameters and "JSON" means a raw JSON body.

| # | File | Method | Query | JSON body (`?` = optional) | Success response |
|---|---|---|---|---|---|
| 1 | `auth.php` | POST | none | `username, password` | `{user_id, username, full_name}` |
| 2 | `auth.php` | GET | `action=me` | none | `{user_id, username, full_name}` |
| 3 | `auth.php` | POST | `action=logout` | `{}` | `{ok:true}` |
| 4 | `categories.php` | GET | none | none | `[{category_id, name, item_count}]` |
| 5 | `categories.php` | POST | none | `name` | 201 `{category_id}` |
| 6 | `categories.php` | PUT | `id` | `name` | `{ok:true}` |
| 7 | `categories.php` | DELETE | `id` | none | `{ok:true}`, or 409 if it has items |
| 8 | `items.php` | GET | `search?, category?, status?, low_stock?` | none | Array of items from `v_item_stock` |
| 9 | `items.php` | GET | `id` | none | One item plus `price_history[]` |
| 10 | `items.php` | POST | none | `category_id, item_code, name, unit, unit_price, low_stock_level?` | 201 `{item_id}` |
| 11 | `items.php` | PUT | `id` | Any of `category_id, name, unit, unit_price, low_stock_level, status` | `{ok:true}` |
| 12 | `items.php` | DELETE | `id` | none | `{archived:true}` if it has history, otherwise `{ok:true}` |
| 13 | `customers.php` | GET | `type?, search?` | none | Array of customers with `contacts[]` |
| 14 | `customers.php` | GET | `id` | none | One customer plus `outstanding` |
| 15 | `customers.php` | POST | none | `name, address, customer_type, contacts?[]` + subtype fields | 201 `{customer_id}` |
| 16 | `customers.php` | PUT | `id` | Same as POST | `{ok:true}` |
| 17 | `customers.php` | DELETE | `id` | none | `{ok:true}`, or 409 if it has deliveries |
| 18 | `stock_in.php` | GET | `item_id?, from?, to?` | none | Array of receipts |
| 19 | `stock_in.php` | POST | none | `item_id, quantity, date_received, remarks?` | 201 `{stock_in_id}` |
| 20 | `stock_in.php` | DELETE | `id` | none | `{ok:true}`, or 409 if stock would go negative |
| 21 | `adjustments.php` | GET | `item_id?, from?, to?` | none | Array with `system_qty, counted_qty, variance` |
| 22 | `adjustments.php` | POST | none | `item_id, counted_quantity, adjust_date, reason?` | 201 `{adjustment_id}` |
| 23 | `stock_card.php` | GET | none | none | `{items:[...]}` for the picker |
| 24 | `stock_card.php` | GET | `item_id, from?, to?` | none | `{item:{...}, entries:[{move_date, move_type, qty, balance}]}` |
| 25 | `deliveries.php` | GET | `status?, order_type?, customer_id?, from?, to?, unpaid?` | none | Array of deliveries with balances |
| 26 | `deliveries.php` | GET | `id` | none | One delivery plus `subtype`, `items[]`, `payments[]` |
| 27 | `deliveries.php` | POST | none | `customer_id, delivery_date, order_type, items[], receipt_no?` + subtype fields | 201 `{delivery_id, receipt_no}` |
| 28 | `deliveries.php` | PUT | `id` | `status` (only `CANCELLED`) | `{delivery_id, status}` |
| 29 | `deliveries.php` | DELETE | `id` | none | `{ok:true}`. Must be cancelled and unpaid. |
| 30 | `payments.php` | GET | `delivery_id?, customer_id?, from?, to?` | none | Array of payments |
| 31 | `payments.php` | POST | none | `delivery_id, amount, payment_date, method?, reference_no?, remarks?` | 201 `{payment_id, remaining_balance}` |
| 32 | `dashboard.php` | GET | none | none | KPI object plus `revenue_trend[], top_items[], low_stock[]` |
| 33 | `reports.php` | GET | `report=matrix, from, to` | none | `[{item_id, item_code, name, category, unit, beginning, in_qty, out_qty, adj, ending}]` |
| 34 | `reports.php` | GET | `report=summary, from, to` | none | `{revenue, collected, deliveries_count, outflow_value}` |
| 35 | `reports.php` | GET | `report=revenue, from, to` | none | `[{ym, revenue, collected, deliveries_count}]` |
| 36 | `receipt.php` | GET | `id` | none | HTML page, not JSON |

Allowed values:

- `customer_type`: `SCHOOL`, `OFFICE`
- `school_level`: `ELEMENTARY`, `JUNIOR_HIGH`, `SENIOR_HIGH`, `COLLEGE`, `OTHER`
- `office_type`: `GOVERNMENT`, `PRIVATE`
- `contact_type`: `MOBILE`, `LANDLINE`, `EMAIL`
- `order_type`: `DIRECT`, `BIDDING`
- `method`: `CASH`, `CHECK`, `BANK TRANSFER`, `OTHER`
- Dates: `YYYY-MM-DD`

Money from `deliveries.php` and `payments.php` comes back as strings such as `"120.00"`. Money from `items.php`, `dashboard.php` and `reports.php` comes back as numbers.

## 1.4 Postman guide

### Setup

1. Start Apache and MySQL in XAMPP.
2. Create a Postman environment with `base_url` = `http://localhost/PMS/api`.
3. Add these empty variables: `category_id`, `item_id`, `stock_in_id`, `school_id`, `office_id`, `direct_id`, `bidding_id`.
4. For every POST or PUT, choose **Body > raw > JSON**. Postman then adds this header for you:

```text
Content-Type: application/json
```

5. Run the requests **in the order below**. After each "Save" note, copy the returned number into that variable.

Postman keeps the `PMS_SESSION` cookie automatically after login, so you don't need an auth header. If `localhost` loses the cookie, check that every URL uses the same host.

### A. Login

**A1. Rejected form-data (expect 415).** `POST {{base_url}}/auth.php` with Body > form-data, any fields.

**A2. Test the guard (expect 401).** `GET {{base_url}}/items.php` before logging in.

**A3. Login (expect 200).** `POST {{base_url}}/auth.php`. Use the owner password from `README.md`, section 5.

```json
{ "username": "owner", "password": "PASTE_PASSWORD_HERE" }
```

**A4. Who am I (expect 200).** `GET {{base_url}}/auth.php?action=me`

### B. Categories

**B1. List.** `GET {{base_url}}/categories.php`

**B2. Create (201).** `POST {{base_url}}/categories.php`. Save `category_id`.

```json
{ "name": "Postman Test" }
```

**B3. Rename.** `PUT {{base_url}}/categories.php?id={{category_id}}`

```json
{ "name": "Postman Test Renamed" }
```

### C. Items

**C1. Create (201).** `POST {{base_url}}/items.php`. Save `item_id`.

```json
{
  "category_id": {{category_id}},
  "item_code": "PM-0001",
  "name": "Postman Test Item",
  "unit": "piece",
  "unit_price": 10.50,
  "low_stock_level": 5
}
```

**C2. Blocked category delete (409).** `DELETE {{base_url}}/categories.php?id={{category_id}}`

**C3. List with filters.** `GET {{base_url}}/items.php?search=PM-&status=ACTIVE`. Add `&category=1` or `&low_stock=1` to try the other filters.

**C4. Change the price.** `PUT {{base_url}}/items.php?id={{item_id}}`

```json
{ "unit_price": 12.00, "low_stock_level": 3 }
```

**C5. Show the trigger result.** `GET {{base_url}}/items.php?id={{item_id}}`. `price_history` has 2 rows, written by `trg_item_price_ins` and `trg_item_price_log`.

### D. Stock

**D1. Receive stock (201).** `POST {{base_url}}/stock_in.php`. Save `stock_in_id`.

```json
{ "item_id": {{item_id}}, "quantity": 100, "date_received": "2026-11-01", "remarks": "Postman test" }
```

**D2. List receipts.** `GET {{base_url}}/stock_in.php?item_id={{item_id}}&from=2026-01-01&to=2026-12-31`

**D3. Physical count (201).** `POST {{base_url}}/adjustments.php`

```json
{ "item_id": {{item_id}}, "counted_quantity": 98, "adjust_date": "2026-11-02", "reason": "Postman count" }
```

**D4. List counts.** `GET {{base_url}}/adjustments.php?item_id={{item_id}}&from=2026-01-01&to=2026-12-31`. Expect `variance: -2`.

**D5. Item picker.** `GET {{base_url}}/stock_card.php`

**D6. Stock card.** `GET {{base_url}}/stock_card.php?item_id={{item_id}}&from=2026-01-01&to=2026-12-31`. Expect the balance to go 100, then 98.

### E. Customers

**E1. Create a school (201).** `POST {{base_url}}/customers.php`. Save `customer_id` as `school_id`.

```json
{
  "name": "Postman Elementary School",
  "address": "Zamboanga City",
  "customer_type": "SCHOOL",
  "school_level": "ELEMENTARY",
  "head_name": "Sample Principal",
  "contacts": [ { "contact_type": "MOBILE", "contact_value": "09170000000" } ]
}
```

**E2. Create an office (201).** `POST {{base_url}}/customers.php`. Save `customer_id` as `office_id`.

```json
{
  "name": "Postman City Office",
  "address": "Zamboanga City",
  "customer_type": "OFFICE",
  "office_type": "GOVERNMENT",
  "contact_person": "Sample Officer",
  "contacts": []
}
```

**E3. List.** `GET {{base_url}}/customers.php?type=SCHOOL&search=Postman`

**E4. One customer.** `GET {{base_url}}/customers.php?id={{school_id}}`

**E5. Update.** `PUT {{base_url}}/customers.php?id={{school_id}}`

```json
{
  "name": "Postman Elementary School",
  "address": "Zamboanga City",
  "customer_type": "SCHOOL",
  "school_level": "COLLEGE",
  "contacts": []
}
```

### F. Deliveries

**F1. Direct delivery (201).** `POST {{base_url}}/deliveries.php`. Save `delivery_id` as `direct_id`.

```json
{
  "customer_id": {{school_id}},
  "delivery_date": "2026-11-05",
  "order_type": "DIRECT",
  "po_number": "PO-TEST-1",
  "po_date": "2026-11-04",
  "items": [ { "item_id": {{item_id}}, "quantity": 10, "unit_price": 12 } ]
}
```

**F2. Bidding delivery (201).** Same URL. Save `delivery_id` as `bidding_id`.

```json
{
  "customer_id": {{office_id}},
  "delivery_date": "2026-11-06",
  "order_type": "BIDDING",
  "bid_ref_no": "BID-TEST-1",
  "delivery_deadline": "2026-11-30",
  "items": [ { "item_id": {{item_id}}, "quantity": 5, "unit_price": 12 } ]
}
```

**F3. Not enough stock (409, from `trg_di_stock_check`).** Same URL.

```json
{
  "customer_id": {{school_id}},
  "delivery_date": "2026-11-05",
  "order_type": "DIRECT",
  "po_number": "PO-TEST-2",
  "po_date": "2026-11-04",
  "items": [ { "item_id": {{item_id}}, "quantity": 9999, "unit_price": 12 } ]
}
```

**F4. Bidding for a school (409, from `trg_bd_office_only`).** Same URL.

```json
{
  "customer_id": {{school_id}},
  "delivery_date": "2026-11-05",
  "order_type": "BIDDING",
  "bid_ref_no": "BID-TEST-2",
  "delivery_deadline": "2026-11-30",
  "items": [ { "item_id": {{item_id}}, "quantity": 1, "unit_price": 12 } ]
}
```

**F5. List.** `GET {{base_url}}/deliveries.php?status=DELIVERED&order_type=DIRECT&customer_id={{school_id}}&from=2026-01-01&to=2026-12-31&unpaid=1`

**F6. One delivery.** `GET {{base_url}}/deliveries.php?id={{direct_id}}`

### G. Payments

**G1. Pay part of it (201).** `POST {{base_url}}/payments.php`. Expect `remaining_balance: 70`.

```json
{
  "delivery_id": {{direct_id}},
  "amount": 50,
  "payment_date": "2026-11-07",
  "method": "CASH",
  "reference_no": "OR-TEST-1",
  "remarks": "Postman partial payment"
}
```

**G2. Overpayment (409).** Same URL.

```json
{ "delivery_id": {{direct_id}}, "amount": 99999, "payment_date": "2026-11-07", "method": "CASH" }
```

**G3. List.** `GET {{base_url}}/payments.php?delivery_id={{direct_id}}&from=2026-01-01&to=2026-12-31`

### H. Reports

| Step | Request |
|---|---|
| H1 | `GET {{base_url}}/dashboard.php` |
| H2 | `GET {{base_url}}/reports.php?report=matrix&from=2026-01-01&to=2026-12-31` |
| H3 | `GET {{base_url}}/reports.php?report=summary&from=2026-01-01&to=2026-12-31` |
| H4 | `GET {{base_url}}/reports.php?report=revenue&from=2026-01-01&to=2026-12-31` |
| H5 | `GET {{base_url}}/receipt.php?id={{direct_id}}`, then open Postman's **Preview** tab to see the HTML |

### I. Cancel and clean up

Run these in order.

**I1. Cancel a paid delivery (409).** `PUT {{base_url}}/deliveries.php?id={{direct_id}}`

```json
{ "status": "CANCELLED" }
```

**I2. Delete before cancelling (409).** `DELETE {{base_url}}/deliveries.php?id={{bidding_id}}`

**I3. Cancel (200).** `PUT {{base_url}}/deliveries.php?id={{bidding_id}}` with the same body as I1.

**I4. Delete (200).** `DELETE {{base_url}}/deliveries.php?id={{bidding_id}}`

**I5. Delete a stock-in that is in use (409).** `DELETE {{base_url}}/stock_in.php?id={{stock_in_id}}`

**I6. Item with history is archived.** `DELETE {{base_url}}/items.php?id={{item_id}}`. Expect `{"archived":true}`.

**I7. Delete a customer with deliveries (409).** `DELETE {{base_url}}/customers.php?id={{school_id}}`

**I8. Delete a customer with none (200).** `DELETE {{base_url}}/customers.php?id={{office_id}}`

**I9. Successful category delete (optional).** Create a new category as in B2, then `DELETE {{base_url}}/categories.php?id=NEW_ID`.

**I10. Log out.** `POST {{base_url}}/auth.php?action=logout`

```json
{}
```

**I11. Confirm (401).** `GET {{base_url}}/auth.php?action=me`

These tests leave rows in your database (the item, school and direct delivery). Run them on a practice copy if you need the data to stay clean for the demo.

---

# Phase 2: Views and triggers

## 2.1 What you already have

| Object | Name | Purpose |
|---|---|---|
| Views | `v_stock_movement`, `v_item_stock`, `v_delivery_balance` | Stock ledger, current stock, delivery balances |
| Triggers | `trg_di_stock_check`, `trg_si_delete_guard`, `trg_bd_office_only`, `trg_payment_no_overpay` | Enforce business rules |
| Triggers | `trg_item_price_ins`, `trg_item_price_log` | Record price history |
| Triggers | `trg_si_audit`, `trg_di_audit`, `trg_delivery_cancel_audit`, `trg_sa_audit` | Stock audit trail |
| Function | `fn_min_balance_from` | Lowest future stock balance |
| Procedure | `sp_record_delivery_payment` | Payment transaction with row lock |

The proposals below add to these without repeating them.

## 2.2 Proposed objects

| Object | Replaces | Concepts shown |
|---|---|---|
| `v_delivery_detail` | The 4-table join in `deliveries.php:23-31` | `INNER JOIN`, `LEFT JOIN`, correlated subquery |
| `v_customer_account` | Customer joins and the balance query in `customers.php:102-117` | `RIGHT JOIN`, `LEFT JOIN`, derived table |
| `v_monthly_summary` | 3 queries and 3 PHP arrays in `reports.php:123-153`, and the trend in `dashboard.php:74-88` | `UNION`, derived tables, `LEFT JOIN` |
| `trg_delivery_status_guard` | The PHP payment check in `deliveries.php:317-321` | `BEFORE UPDATE`, `OLD`, `NEW`, `SIGNAL` |
| `trg_item_status_log` | Nothing. `item` has no record of when it was archived. | `AFTER UPDATE`, `OLD`, `NEW` |

Save this as `sql/08_advanced_objects.sql` and run it after files 01 to 07:

```sql
USE pms_inventory;
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- VIEW 1: one row per delivery with customer, order subtype and money totals
CREATE OR REPLACE VIEW v_delivery_detail AS
SELECT v.delivery_id, v.receipt_no, v.customer_id, v.delivery_date, v.status,
       v.total_amount, v.total_paid, v.balance,
       c.name AS customer_name, c.customer_type, d.order_type,
       dd.po_number, dd.po_date, bd.bid_ref_no, bd.delivery_deadline,
       (SELECT COUNT(*)
          FROM delivery_item di
         WHERE di.delivery_id = v.delivery_id) AS line_count
FROM v_delivery_balance v
INNER JOIN delivery d ON d.delivery_id = v.delivery_id
INNER JOIN customer c ON c.customer_id = v.customer_id
LEFT JOIN direct_delivery dd ON dd.delivery_id = v.delivery_id
LEFT JOIN bidding_delivery bd ON bd.delivery_id = v.delivery_id;

-- VIEW 2: every customer with subtype details and account totals
CREATE OR REPLACE VIEW v_customer_account AS
SELECT c.customer_id, c.name, c.address, c.customer_type,
       s.school_level, s.head_name, o.office_type, o.contact_person,
       COALESCE(a.delivery_count, 0) AS delivery_count,
       COALESCE(a.total_billed, 0)   AS total_billed,
       COALESCE(a.total_paid, 0)     AS total_paid,
       COALESCE(a.outstanding, 0)    AS outstanding
FROM (
       SELECT customer_id,
              COUNT(*)          AS delivery_count,
              SUM(total_amount) AS total_billed,
              SUM(total_paid)   AS total_paid,
              SUM(balance)      AS outstanding
         FROM v_delivery_balance
        WHERE status = 'DELIVERED'
        GROUP BY customer_id
     ) a
RIGHT JOIN customer c ON c.customer_id = a.customer_id
LEFT JOIN school s ON s.customer_id = c.customer_id
LEFT JOIN office o ON o.customer_id = c.customer_id;

-- VIEW 3: one row per month that has a delivery or a payment
CREATE OR REPLACE VIEW v_monthly_summary AS
SELECT m.ym,
       COALESCE(r.revenue, 0)          AS revenue,
       COALESCE(r.delivered_count, 0)  AS delivered_count,
       COALESCE(p.collected, 0)        AS collected,
       COALESCE(a.deliveries_count, 0) AS deliveries_count
FROM (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym FROM delivery
       UNION
       SELECT DATE_FORMAT(payment_date, '%Y-%m') FROM payment
     ) m
LEFT JOIN (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym,
              SUM(total_amount) AS revenue,
              COUNT(*) AS delivered_count
         FROM v_delivery_balance
        WHERE status = 'DELIVERED'
        GROUP BY DATE_FORMAT(delivery_date, '%Y-%m')
     ) r ON r.ym = m.ym
LEFT JOIN (
       SELECT DATE_FORMAT(payment_date, '%Y-%m') AS ym, SUM(amount) AS collected
         FROM payment
        GROUP BY DATE_FORMAT(payment_date, '%Y-%m')
     ) p ON p.ym = m.ym
LEFT JOIN (
       SELECT DATE_FORMAT(delivery_date, '%Y-%m') AS ym, COUNT(*) AS deliveries_count
         FROM delivery
        GROUP BY DATE_FORMAT(delivery_date, '%Y-%m')
     ) a ON a.ym = m.ym;

-- Audit table used by TRIGGER 2
CREATE TABLE IF NOT EXISTS item_status_log (
    log_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    item_id INT UNSIGNED NOT NULL,
    old_status ENUM('ACTIVE', 'ARCHIVED') NOT NULL,
    new_status ENUM('ACTIVE', 'ARCHIVED') NOT NULL,
    changed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_isl_item_time (item_id, changed_at),
    CONSTRAINT fk_isl_item FOREIGN KEY (item_id) REFERENCES item(item_id)
        ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

DROP TRIGGER IF EXISTS trg_delivery_status_guard;
DROP TRIGGER IF EXISTS trg_item_status_log;

DELIMITER //

-- TRIGGER 1: enforces the delivery cancellation rules in the database
CREATE TRIGGER trg_delivery_status_guard
BEFORE UPDATE ON delivery
FOR EACH ROW
BEGIN
    IF OLD.status = 'CANCELLED' AND NEW.status = 'DELIVERED' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A cancelled delivery cannot be restored';
    END IF;

    IF OLD.status = 'DELIVERED' AND NEW.status = 'CANCELLED'
       AND EXISTS (SELECT 1 FROM payment WHERE delivery_id = OLD.delivery_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Delivery has payments and cannot be cancelled';
    END IF;
END//

-- TRIGGER 2: records every archive or restore of an item
CREATE TRIGGER trg_item_status_log
AFTER UPDATE ON item
FOR EACH ROW
BEGIN
    IF NEW.status <> OLD.status THEN
        INSERT INTO item_status_log (item_id, old_status, new_status)
        VALUES (NEW.item_id, OLD.status, NEW.status);
    END IF;
END//

DELIMITER ;
```

Why these two triggers matter: restoring a cancelled delivery would take stock out again without passing the stock check, and nothing in the database prevents it today. Putting the payment rule in the database also means it applies to any SQL, not only to `deliveries.php`.

## 2.3 PHP integration

**`api/deliveries.php`: use the view.** Replace the `$sql` assignment inside `delivery_base_query()`:

```php
$sql = 'SELECT * FROM v_delivery_detail v';
```

Then change the `order_type` filter, because the `delivery` alias is gone:

```php
$where[] = 'v.order_type = ?';
```

**`api/customers.php`: use the view.** Replace the outstanding-balance query in the `$id > 0` branch:

```php
$stmt = $pdo->prepare('SELECT outstanding FROM v_customer_account WHERE customer_id = ?');
$stmt->execute([$id]);
$row['outstanding'] = (float)$stmt->fetchColumn();
```

Replace the start of the list query. The existing `c.customer_type`, `c.name` and `c.address` filters keep working because of the alias:

```php
$sql = 'SELECT * FROM v_customer_account c WHERE 1=1';
```

Each customer in the list now also includes `delivery_count`, `total_billed`, `total_paid` and `outstanding`.

**`api/reports.php`: use the view.** Replace the three queries and maps (`$revRows` through `$cntMap`) and the `$rows` loop:

```php
$st = $pdo->prepare(
    'SELECT ym, revenue, collected, deliveries_count
       FROM v_monthly_summary
      WHERE ym BETWEEN ? AND ?'
);
$st->execute([substr($from, 0, 7), substr($to, 0, 7)]);
$monthMap = [];
foreach ($st->fetchAll() as $r) {
    $monthMap[$r['ym']] = $r;
}

$rows = [];
foreach ($yms as $ymKey) {
    $rows[] = [
        'ym'               => $ymKey,
        'revenue'          => (float)($monthMap[$ymKey]['revenue'] ?? 0),
        'collected'        => (float)($monthMap[$ymKey]['collected'] ?? 0),
        'deliveries_count' => (int)($monthMap[$ymKey]['deliveries_count'] ?? 0),
    ];
}
json_ok($rows);
```

> **Behavior change:** the view works in whole months. A range such as `2026-03-15` to `2026-03-20` would now return all of March. Keep the old queries if the report must support partial months.

**`api/dashboard.php`: use the view.** Replace the `$trend` block:

```php
$trend = $pdo->prepare('SELECT ym, revenue, delivered_count FROM v_monthly_summary WHERE ym >= ?');
$trend->execute([date('Y-m', strtotime('-5 month'))]);
foreach ($trend->fetchAll() as $r) {
    $k = $r['ym'];
    if (isset($months[$k])) {
        $months[$k]['total'] = (float)$r['revenue'];
        $months[$k]['deliveries'] = (int)$r['delivered_count'];
    }
}
```

**`api/deliveries.php`: rely on the trigger.** In the `PUT` block, delete the four `$stPaid` lines and keep the update:

```php
$pdo->prepare("UPDATE delivery SET status = 'CANCELLED' WHERE delivery_id = ?")->execute([$id]);
json_ok(['delivery_id' => $id, 'status' => 'CANCELLED']);
```

No `try/catch` is needed. If the trigger raises `SIGNAL 45000`, the handler in `_bootstrap.php:92` returns HTTP 409 with the trigger's message. Keep the `$stPaid` check in the `DELETE` block, because the trigger only covers `UPDATE`.

**`api/items.php`: show the trigger's log.** `PUT` and `DELETE` need no changes, because the trigger runs on its own. Add this in the `$id > 0` branch, before `json_ok($item)`:

```php
$stmt = $pdo->prepare(
    'SELECT old_status, new_status, changed_at
       FROM item_status_log
      WHERE item_id = ?
      ORDER BY changed_at DESC'
);
$stmt->execute([$id]);
$item['status_history'] = $stmt->fetchAll();
```

---

# Phase 3: Defense preparation

## 3.1 Professor Q&A

**Q1. How does your API prevent SQL injection?**
Every value goes through a PDO prepared statement with `?` placeholders, and `config/db.php` turns off emulated prepares. The database receives the SQL and the values separately, so input can't change the query. In `items.php`, the `PUT` builds column names dynamically, but those names are written in the code and only the values come from the user.

**Q2. Why isn't stock a column in the `item` table?**
Stock on hand is derived data, because it can be calculated from `stock_in`, `delivery_item` and `stock_adjustment`. A stored copy could disagree with those records. The view always calculates it from the source, and cancelling a delivery restores stock automatically because `v_stock_movement` only counts `DELIVERED` rows. The tradeoff is that the sum is recalculated on every read.

**Q3. Explain INNER, LEFT and RIGHT JOIN using your views.**
`v_delivery_detail` uses `INNER JOIN customer` because every delivery must have a customer. It uses `LEFT JOIN direct_delivery` and `bidding_delivery` because a delivery has only one of those subtypes, and the other columns become `NULL`. `v_customer_account` uses `RIGHT JOIN customer` so customers with no deliveries still appear, and `COALESCE` turns their `NULL` totals into 0.

**Q4. What is the difference between BEFORE and AFTER triggers, and OLD and NEW?**
A `BEFORE` trigger runs before the row is written, so it can reject the change, as `trg_delivery_status_guard` does with `SIGNAL`. An `AFTER` trigger runs once the change has succeeded, so it suits logging, as in `trg_item_status_log`. `OLD` holds the row's previous values and `NEW` holds the incoming ones. `INSERT` has only `NEW`, `DELETE` has only `OLD`, and `UPDATE` has both.

**Q5. Why do your views calculate totals in subqueries instead of joining everything and using SUM?**
Joining `delivery_item` and `payment` directly would pair every item with every payment. A delivery with 3 items and 2 payments would produce 6 rows, which inflates both totals. `v_delivery_balance` totals each table in its own subquery first, so each delivery has one row per table before the join.

**Possible follow-up: does a view store data?**
No. A view is a saved query that runs when you select from it. Views with `GROUP BY` or `UNION`, like these, are also not updatable, so changes go through the base tables.

## 3.2 Emoji UI enhancements

Keep the words next to each emoji so badges stay clear for screen readers and in print. Leave `api/receipt.php` as it is, since it's a formal printed document.

**Navigation, in `js/ui.js:4-14`:**

```js
const NAV = [
  { key: 'dashboard',  ico: '📊', label: 'Dashboard',      href: 'dashboard.html',  group: null },
  { key: 'items',      ico: '📦', label: 'Items',          href: 'items.html',      group: 'Inventory' },
  { key: 'stock_in',   ico: '📥', label: 'Stock In',       href: 'stock_in.html',   group: 'Inventory' },
  { key: 'stock_card', ico: '🗂️', label: 'Stock Card',     href: 'stock_card.html', group: 'Inventory' },
  { key: 'count',      ico: '🔢', label: 'Physical Count', href: 'count.html',      group: 'Inventory' },
  { key: 'customers',  ico: '👥', label: 'Customers',      href: 'customers.html',  group: 'Sales' },
  { key: 'deliveries', ico: '🚚', label: 'Deliveries',     href: 'deliveries.html', group: 'Sales' },
  { key: 'payments',   ico: '💰', label: 'Payments',       href: 'payments.html',   group: 'Sales' },
  { key: 'reports',    ico: '📈', label: 'Reports',        href: 'reports.html',    group: 'Insights' },
];
```

Emojis are wider than the current icons, so change `css/app.css:80` to:

```css
.nav a .nav-ico { width: 22px; text-align: center; opacity: 1; }
```

**Status badges, in `js/ui.js:33-34`.** One change updates every page that calls `UI.badge`:

```js
const BADGE_ICONS = {
  ACTIVE: '🟢', ARCHIVED: '🗄️', DELIVERED: '✅', CANCELLED: '❌',
  SCHOOL: '🏫', OFFICE: '🏢', DIRECT: '🧾', BIDDING: '📋',
  IN: '📥', OUT: '📤', ADJ: '🔧',
  MATCHED: '✔️', OVER: '📈', SHORT: '⚠️',
  PAID: '💚', UNPAID: '⚠️'
};

const badge = (text, tone = 'mute') => {
  const icon = BADGE_ICONS[String(text).split(' ').pop()] || '';
  const iconHTML = icon ? `<span aria-hidden="true">${icon}</span> ` : '';
  return `<span class="badge ${esc(tone)}">${iconHTML}${esc(text)}</span>`;
};
```

**Payment status badge.** The schema has no "Pending" status, only `DELIVERED` and `CANCELLED`. The useful equivalent is unpaid, which comes from `balance`. In `js/deliveries.js`, `bal` is already calculated at line 82, so add this as a table cell (and add a matching column heading):

```js
<td>${d.status === 'DELIVERED'
  ? UI.badge(bal > 0 ? 'UNPAID' : 'PAID', bal > 0 ? 'warn' : 'pos')
  : ''}</td>
```

**Buttons.** Use emojis only on the main actions, so tables don't get cluttered:

| Button | Where | New label |
|---|---|---|
| `+ Add Item` | `js/items.js:29` | `➕ Add Item` |
| `Save` | `js/items.js:157` | `💾 Save` |
| `Delete` | `js/items.js:95` | `🗑️ Delete` |
| `Delete` (confirm dialog) | `js/ui.js:58` | `🗑️ Delete` |
| `Logout` | `js/ui.js:111` | `🚪 Logout` |

The emoji snippets in this section are suggestions and were not run in a browser. Check them on a phone-width screen after applying them.
