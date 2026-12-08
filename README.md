# PMS Inventory Tracking & Delivery Monitoring System
# ADS PMS Trading — WMSU Project

---

## Overview
Zero-framework PHP/MySQL web application for inventory tracking and delivery monitoring
for PMS School and Office Supplies Trading. Single-owner, single-branch, local deployment
on XAMPP. Receipt export: printable PDF via browser print CSS (DOCX/PPTX deferred).

## Stack
| Layer | Technology |
| :--- | :--- |
| Database | MariaDB/MySQL 8 (InnoDB, utf8mb4_unicode_ci, Views, Triggers, Stored Procedures) |
| Backend | PHP 8+ (PDO prepared statements, sessions, REST-style JSON API) |
| Frontend | Vanilla HTML5 / CSS3 / JavaScript (fetch API) |
| Server | XAMPP (Apache + MySQL), `C:\xampp\htdocs\PMS` |

## Project Structure
```
PMS/
├── sql/                      # Load into the "pms_inventory" DB in numbered order
│   ├── 01_schema.sql         # 15-table schema (3NF/4NF, supertype/subtype)
│   ├── 02_views.sql          # v_stock_movement, v_item_stock, v_delivery_balance
│   ├── 03_triggers.sql       # 10 triggers: 6 business rules + 4 stock-audit (idempotent)
│   ├── 04_seed.sql           # Default categories + owner account
│   ├── 05_reports.sql        # Analytical queries
│   ├── 06_procedures.sql     # sp_record_delivery_payment (atomic, row-locked payments)
│   ├── 07_sample_data.sql    # Optional sample/demo dataset (items, stock, deliveries, payments) — safe to re-run
│   ├── 08_advanced_objects.sql # Reporting views, delivery status guard, item status log
│   └── 09_item_code_automation.sql # Category code prefix + description, automatic item codes, speed indexes
├── config/db.php             # PDO singleton collation-pinned (utf8mb4_unicode_ci)
├── api/                      # JSON endpoints + receipt page (see API_SPEC.md; lists are paged)
│   ├── _bootstrap.php        # Session, JSON responders, SQLSTATE->409 mapper
│   ├── auth.php              # login / me / logout
│   ├── items.php             # CRUD + automatic item codes + archive/restore + price & status history
│   ├── categories.php        # Category CRUD with code prefix + description
│   ├── customers.php         # customer + school/office subtype + contacts (transactional)
│   ├── stock_in.php          # Stock receipts: single or cart, edit + delete guards
│   ├── stock_card.php        # Movement ledger with running balance, newest first
│   ├── deliveries.php        # Atomic delivery transactions (DIRECT/BIDDING subtypes)
│   ├── payments.php          # Payment recording (overpay guard)
│   ├── adjustments.php       # Physical count variance records
│   ├── dashboard.php         # KPI aggregates
│   ├── reports.php           # matrix / summary / revenue periods
│   └── receipt.php           # Printable HTML delivery receipt (auto window.print())
├── css/app.css               # Full design system (single source of UI classes)
├── js/                       # api.js (wb client), ui.js (shell/toasts/modals), per-page JS
├── scripts/
│   ├── smoke.ps1             # ~100-check live HTTP smoke suite (PowerShell + curl.exe)
│   ├── postman_run.js        # Runs the Postman collection with plain Node (no Newman needed)
│   ├── _pw.php               # Temp owner-password helper used by smoke.ps1
│   ├── api_tests.sh          # Legacy cURL tests (bash)
│   └── verify.php            # Legacy verifier
├── postman/                  # PMS_API_Collection.json + PMS_Local_Environment.json (see POSTMAN_TUTORIAL.md)
├── login.html                # Auth page
├── dashboard.html            # Live KPIs + low stock
├── items.html                # Inventory catalog & low-stock tags
├── stock_in.html             # Restock logger
├── stock_card.html           # Digital stock card ledger
├── customers.html            # Schools/Offices directory (subtypes + contacts)
├── deliveries.html           # Delivery log, balances, receipts
├── delivery_new.html         # Order fulfilment (Direct/Bidding)
├── payments.html             # Collection entry (unpaid delivery focus)
├── count.html                # Physical count / variance adjustments
├── reports.html              # Matrix & revenue analytics
├── index.html                # Entry redirect -> dashboard
├── API_SPEC.md               # Endpoint contract (status codes, JSON shapes)
├── CHANGES.md                # Change log (latest: 2026-11-07 meeting revisions)
├── ReadMeUpdate.md           # Summary of the latest rebuild + hotfixes
├── STUDY_GUIDE.md            # Presentation prep: flows, trigger/procedure walkthrough, Q&A
└── README.md
```

## Setup Instructions (New User / Groupmate Guide)

### 0. Requirements
- Windows laptop with [XAMPP](https://www.apachefriends.org/) (**8.0 or newer** — includes PHP 8+, Apache, and MariaDB 10.4+).
- Any modern browser (Chrome/Edge/Firefox).
- Nothing else needs installing — the app is zero-framework.

### 1. Copy the project to your laptop
Copy the whole `PMS` folder (zip it, share it, USB, however) and place it **exactly** here:
```
C:\xampp\htdocs\PMS
```
`htdocs` is XAMPP's web root, so the folder name must be `PMS` right under it (no nested
`PMS/PMS`). If XAMPP lives on another drive, use `D:\xampp\htdocs\PMS` and keep everything
relative — no config changes are needed.

### 2. Check `config/db.php`
This file holds the database connection and is the **only file not in Git** (it is in `.gitignore`).
- If you received a zip/folder copy, it is already included — do nothing.
- If you cloned from Git and it is missing, create `config\db.php` with:
```php
<?php
declare(strict_types=1);
date_default_timezone_set('Asia/Manila');
final class Database
{
    private static ?PDO $pdo = null;
    public static function pdo(): PDO
    {
        if (self::$pdo === null) {
            $dsn = 'mysql:host=127.0.0.1;port=3306;dbname=pms_inventory;charset=utf8mb4';
            self::$pdo = new PDO($dsn, 'root', '', [
                PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES   => false,
                PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci",
            ]);
        }
        return self::$pdo;
    }
}
function db(): PDO
{
    return Database::pdo();
}
```

### 3. Start XAMPP
Open the **XAMPP Control Panel** and press **Start** on both:
- **Apache**
- **MySQL**

Both should turn green. If MySQL refuses to start, see Troubleshooting below.

### 4. Import the database (once, on a fresh laptop)
The app expects a database named `pms_inventory`. Load the SQL files **in numbered order**:
`01`–`06`, `08` and `09` are **required**, `07` is **optional** demo data.

| # | File | What it creates | Safe to re-run? |
| :--- | :--- | :--- | :--- |
| 1 | `01_schema.sql` | Database + 15 tables | **No** — drop the DB first |
| 2 | `02_views.sql` | 3 views (`CREATE OR REPLACE`) | Yes |
| 3 | `03_triggers.sql` | `item_stock_audit` table, `fn_min_balance_from` + 10 triggers | Yes |
| 4 | `04_seed.sql` | 3 categories + owner account | Yes (keeps an existing owner password) |
| 5 | `05_reports.sql` | Nothing — runs a sample movement report (read-only) | Yes |
| 6 | `06_procedures.sql` | `sp_record_delivery_payment` | Yes |
| 7 | `07_sample_data.sql` | Optional demo data | Yes (guarded) |
| 8 | `08_advanced_objects.sql` | 3 reporting views, `item_status_log`, 2 more triggers | Yes |
| 9 | `09_item_code_automation.sql` | Category `code_prefix` + `description`, `fn_next_item_code`, `trg_item_auto_code`, refreshed `v_item_stock`, 5 indexes | Yes (MariaDB 10.4+; uses `IF NOT EXISTS`) |

**Option A — phpMyAdmin (easiest):** open `http://localhost/phpmyadmin` → *New* → create
database name `pms_inventory`, collation `utf8mb4_unicode_ci` → select it → *Import* tab →
upload each file in order: `01_schema.sql`, `02_views.sql`, `03_triggers.sql`, `04_seed.sql`,
`05_reports.sql`, `06_procedures.sql`, optionally `07_sample_data.sql`, then `08_advanced_objects.sql`
and `09_item_code_automation.sql`.

**Option B — command line (paste all in one go):**
```
"C:\xampp\mysql\bin\mysql.exe" -u root -e "source C:/xampp/htdocs/PMS/sql/01_schema.sql; source C:/xampp/htdocs/PMS/sql/02_views.sql; source C:/xampp/htdocs/PMS/sql/03_triggers.sql; source C:/xampp/htdocs/PMS/sql/04_seed.sql; source C:/xampp/htdocs/PMS/sql/05_reports.sql; source C:/xampp/htdocs/PMS/sql/06_procedures.sql; source C:/xampp/htdocs/PMS/sql/08_advanced_objects.sql; source C:/xampp/htdocs/PMS/sql/09_item_code_automation.sql;"
```
With demo data, add `source C:/xampp/htdocs/PMS/sql/07_sample_data.sql;` right after `06_procedures.sql`.
Files 02–09 can be re-run safely. `01_schema.sql` cannot (tables already exist):
to rebuild from scratch run `DROP DATABASE pms_inventory;` first.

**Quick sanity check** in phpMyAdmin: 17 tables, 6 views, 13 triggers, 1 procedure, 2 functions (`fn_min_balance_from`, `fn_next_item_code`).
With demo data: 14 items, 7 customers, 9 deliveries, 6 payments, 3 adjustments.

**Optional — sample demo data:** to see populated screens right away (instead of starting
empty), also run `07_sample_data.sql` (same Import tab / append its `source` to the CLI
command). It adds 14 real-product items, 7 Zamboanga-area customers (3 schools, 4 offices),
opening stock, 9 deliveries (3 fully paid, 3 partial, 2 unpaid, 1 cancelled), collections,
and 3 physical-count adjustments — all guarded, so re-running never duplicates or clobbers
data you entered yourself. To undo the demo data: delete the deliveries whose
`receipt_no` is `DR-2026-0101` … `DR-2026-0109`, and stock-in / payment / adjustment rows
marked `sample data` / `sample collection` / `PERIODIC COUNT (sample data)`.

### 5. Owner password
The system is single-user (row `owner` in `user_account`, `CHECK (user_id = 1)`). The seeded
login from `04_seed.sql` is **username `owner` / password `admin123`**. Change it right after
your first login (re-importing `04_seed.sql` keeps your changed password). To set your own password, run (XAMPP shell or terminal):
```
php -r "require 'C:/xampp/htdocs/PMS/config/db.php'; db()->prepare('UPDATE user_account SET password_hash=? WHERE user_id=1')->execute([password_hash('YOUR_NEW_PASSWORD', PASSWORD_DEFAULT)]);"
```

### 6. Access
```
http://localhost/PMS/login.html
```

### Troubleshooting
| Symptom | Fix |
| :--- | :--- |
| MySQL turns yellow / "Error 10061" when importing | Port 3306 already used (often by Skype or another MySQL). In XAMPP Config → `my.ini`, change port or stop the conflicting service, then Start MySQL again. |
| `Access denied for user 'root'@'localhost'` | XAMPP's default MySQL root has an empty password — confirm the copy is XAMPP's MySQL, not an independent installation. |
| Blank page / `CALL sp_record_delivery_payment` fails | `06_procedures.sql` was not imported — run it (Step 4). |
| `Table 'category' already exists` on import | `01_schema.sql` was already loaded. Skip it, or `DROP DATABASE pms_inventory;` and import 01–06 again. |
| Screens are empty | Expected on a fresh install. Import `07_sample_data.sql` for demo data. |
| "Illegal mix of collations" | You skipped `01_schema.sql` — the schema pins `utf8mb4_unicode_ci`; re-import from scratch (drop the DB first). |
| Login loop / generic 500 | `config/db.php` missing or wrong path — see Step 2. |

## Verification
Run the live smoke suite (expects Apache + MySQL running):
```
powershell -ExecutionPolicy Bypass -File C:\xampp\htdocs\PMS\scripts\smoke.ps1
```
About 100 checks: request guards (204 / 415 / 400 / 401), category CRUD and automatic
prefixes, automatic item codes, price and status history, single and cart stock-in, receipt
log names, stock card newest-first with true running balances, exact stock reduction after a
delivery, receipt PO/bid headers, bidding-for-school and office-to-school blocks, payments
(2-decimal and overpay checks), backdated physical counts, dashboard and report totals, cancel
and delete guards. It ends with `RESULT: N passed / 0 failed` and exits with code 1 on any failure.
The suite temporarily swaps the owner password and restores the original hash afterwards.

Postman (or plain Node) end-to-end tests — 11 folders, 100+ requests, 200+ checks:
```
node C:\xampp\htdocs\PMS\scripts\postman_run.js
```
For the click-by-click Postman guide see [POSTMAN_TUTORIAL.md](POSTMAN_TUTORIAL.md).
Both suites create their own test records (names start with `Zz`) and leave them in the database.

Stock invariant enforced end-to-end: `Beginning + In − Out + Adj == Ending`.

## Security Notes
- `config/db.php` is excluded from Git (`.gitignore`).
- Replace `root` with a limited DB user before any non-local deployment.
- Passwords are bcrypt via `password_hash()` / `password_verify()`.
