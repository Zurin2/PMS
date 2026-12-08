# Testing the PMS API with Postman — a beginner's guide

This guide assumes you have **never used Postman before**. Follow the steps in
order. By the end you will have run more than 100 automatic checks against
your own copy of the PMS system and seen them all turn green.

**What is Postman?** A free app that sends requests to a server and shows you
the answer. Our pages (Items, Deliveries, Payments…) talk to the server the
same way. Postman lets you do it by hand, and it can also check the answers
for you automatically.

Files you will use (they are in the project folder):

| File | What it is |
| :--- | :--- |
| `postman/PMS_API_Collection.json` | All the test requests, in 11 numbered folders, each with automatic checks |
| `postman/PMS_Local_Environment.json` | Settings: the server address, the login, and empty boxes the tests fill in while they run |

---

## Step 0 — Start the server and load the database update

1. Open the **XAMPP Control Panel**.
2. Click **Start** next to **Apache** and next to **MySQL**. Both should turn green.
3. Load the database update `sql/09_item_code_automation.sql` (only needed once,
   but running it again is safe). Pick **one** way:

   **Way A — phpMyAdmin (point and click)**
   1. Open `http://localhost/phpmyadmin` in your browser.
   2. Click the database **`pms_inventory`** in the left list.
   3. Click the **Import** tab at the top.
   4. Click **Choose File** and pick `C:\xampp\htdocs\PMS\sql\09_item_code_automation.sql`.
   5. Scroll down and click **Import** (or **Go**). You should see a green
      "Import has been successfully finished" message.

   **Way B — command line**
   Open PowerShell and paste:
   ```powershell
   & "C:\xampp\mysql\bin\mysql.exe" -u root -e "source C:/xampp/htdocs/PMS/sql/09_item_code_automation.sql"
   ```
   No output means it worked.

4. Quick check: open `http://localhost/PMS/login.html`. If the login page appears,
   the server is ready.

> The login used by the tests is the default owner account: username `owner`,
> password `admin123`. If you changed the password, put your password in the
> environment (Step 1, part 4).

---

## Step 1 — Install Postman and import the two files

1. Download **Postman Desktop** from `https://www.postman.com/downloads/` and install it.
   You can skip the sign-in screen ("Continue without an account" / "Skip") if it
   is offered; signing in also works.
2. **Import the files.**
   1. In Postman, click **Import** (top-left, next to your workspace name).
   2. Drag both files into the window, or click **files** and pick
      `postman\PMS_API_Collection.json` and `postman\PMS_Local_Environment.json`.
   3. Click **Import**.
   4. On the left, under **Collections**, you now see **PMS Inventory & Delivery API**.
      Under **Environments** you see **PMS Local**.
3. **Turn the environment on.** At the **top-right** of Postman there is a
   dropdown that says **No environment**. Click it and choose **PMS Local**.
   *If you forget this step every request fails, because Postman will not know
   what `{{base_url}}` means.*
4. (Optional) Click **Environments → PMS Local** to see the settings:

   | Variable | Value | Meaning |
   | :--- | :--- | :--- |
   | `base_url` | `http://localhost/PMS/api` | Where the server is |
   | `username` | `owner` | Login name |
   | `password` | `admin123` | Login password — change it here if yours is different, then **Save** |
   | everything else | (empty) | Filled in by the tests while they run (new ids, codes, stock numbers) |

---

## Step 2 — A tiny cheat sheet

**Methods — what kind of request it is**

| Method | Plain meaning | Example |
| :--- | :--- | :--- |
| `GET` | Read / look something up | List items, open one delivery |
| `POST` | Create something new | Add an item, record a payment |
| `PUT` | Change something that exists | Change a price, cancel a delivery |
| `DELETE` | Remove something | Delete an unused category |

**The JSON body.** For `POST` and `PUT` the data goes in the **Body** tab →
choose **raw** → choose **JSON** in the small dropdown on the right. It looks like:
```json
{ "name": "Ballpen", "unit": "piece", "unit_price": 12.50 }
```
Our server only accepts JSON. If you pick **form-data** or **Text** by mistake,
you get **415**.

**Login cookie.** When the *Login* request succeeds, the server gives Postman a
cookie called `PMS_SESSION` (like a wristband). Postman keeps it and sends it
with every next request automatically. You can see it under **Cookies** (below
the Send button). No cookie → every request answers **401**.

**Variables.** Anything written like `{{item_id_auto}}` is a variable. Postman
replaces it with the value stored in the **PMS Local** environment. The tests
save new values there (for example the id of the item they just created), so
later requests can use them. This is called *chaining*.

**Status codes — the number in the answer**

| Code | Meaning in plain words |
| :--- | :--- |
| `200` | OK — here is what you asked for |
| `201` | Created — saved, here is the new record |
| `204` | Nothing to send (answer to an `OPTIONS` check) |
| `400` | The data you sent is wrong or missing (for example a bad date) |
| `401` | You are not logged in (or the password was wrong) |
| `404` | That record does not exist |
| `409` | Not allowed by a business rule (not enough stock, paying too much, duplicate code…) |
| `415` | You did not send JSON |

**Where to see the result.** After clicking **Send**, the bottom half shows the
answer. The status code is on the right (for example `201 Created`). The
**Test Results** tab shows each automatic check with **PASS** (green) or **FAIL** (red).

---

## Step 3 — Walk through the folders by hand

Open the collection on the left and click the folders **in order** — later
folders use values saved by earlier ones. For each request: click it, click
**Send**, look at the status code, then open **Test Results**.

> Start with **01 → Logout first (clean start)**. It also creates a short
> "run number" (`run_tag`) that is added to the names of the test records, so
> you can run everything many times without "already exists" errors.

| Folder | What you are testing | What to expect |
| :--- | :--- | :--- |
| **01 Auth & Security Guards** | The door. Sending text instead of JSON, sending broken JSON, asking without logging in, a wrong password, then the real login | `204`, `415`, `400`, `401`, `401`, then `200` for **Login** and **Who am I** |
| **02 Categories CRUD** | Making categories. One gets its short code (prefix) made automatically, one with a typed code. A second category with the same code is refused | `201`, `201`, `409` for the duplicate, `200` for update and delete |
| **03 Items CRUD & Auto-Code** | Adding items **without typing a code** — the server gives `PREFIX-0001`. A custom code, a duplicate code (`409`), search and filters, price change (price history), archive and restore (status history) | Look at the answer of *Create item without code*: `item_code` is the category prefix plus `-0001`, for example `ZP7-0001` |
| **04 Stock In (Bulk Cart & Single)** | Receiving one item, then a cart of two items in one go. The receipt log shows names and codes. Editing a receipt | Cart answer lists each item's new `stock_on_hand` |
| **05 Stock Card (Descending)** | The stock card for the test item. Newest date first, running balance adds up | Ledger checks pass; bad dates give `400` |
| **06 Customers CRUD** | A school (the same phone typed twice is saved once), an office, search by name and by phone, one customer with balances | `contacts_saved` is `1` |
| **07 Deliveries & Stock Reduction Proof** | Reads the stock, makes a DIRECT delivery of 4 units, and proves the stock went down by **exactly 4**. Bidding for an office works; bidding for a school, not enough stock, and turning an office with bidding orders into a school are refused. The receipt page shows the PO number with no PHP warnings | `201`, then several `409` (these are **meant** to be refused) |
| **08 Payments** | A partial payment, paying too much (`409`), 3 decimal places (`400`), search and filters | `remaining_balance` is `60.75` |
| **09 Physical Count** | The system quantity on a date, a count with a variance of -1, a backdated count that would break later stock (`409`), counting an archived item (`409`) | `variance` is `-1` |
| **10 Dashboard & Reports** | Dashboard numbers, the movement matrix (every row and the totals add up: beginning + in − out + adj = ending), summary and revenue | All checks green |
| **11 Cancel, Cleanup & Logout** | Cancelling a paid delivery is refused; cancelling an unpaid one returns the stock; deleting things that have history is refused or archives them; logout | Last request answers `401` (you are logged out — that is correct) |

**A red 409 is not always a problem.** Many requests check that a wrong action
is *refused*. Their names end with `→ 409`, and their test says
`Status is 409`. If the Test Results tab is green, the refusal worked.

---

## Step 4 — Run everything automatically

1. Hover over the collection name **PMS Inventory & Delivery API** on the left,
   click the **⋯** (three dots) and choose **Run collection**
   (or click the collection and press the **Run** button at the top right).
2. Make sure the environment dropdown (top-right) still says **PMS Local**.
3. Leave all requests ticked and the order unchanged. Iterations: **1**.
   Delay: **0**.
4. Click **Run PMS Inventory & Delivery API**.
5. Wait a few seconds. At the top you see **Passed** and **Failed** counts.
   The goal: **Failed 0**. Every request shows green ticks.

You can run it again as many times as you like; each run makes its own test
records (their names start with `Zz` and end with the run number). They stay in
the database as normal records — they do not break anything, and you can archive
or delete them from the pages if you want a clean list.

**No Postman? Same tests from the command line.** With Node.js installed:
```powershell
node C:\xampp\htdocs\PMS\scripts\postman_run.js
```
It prints every request with ✓ or ✗ and ends with a line like
`Tests: 210 passed / 0 failed`. (If you have Newman, this also works:
`newman run postman/PMS_API_Collection.json -e postman/PMS_Local_Environment.json`.)

---

## Step 5 — When something goes wrong

| What you see | Why | Fix |
| :--- | :--- | :--- |
| `Could not send request` / `ECONNREFUSED` | Apache is not running | Start **Apache** in XAMPP |
| `500` with a database error, or "Connection refused" in the answer | MySQL is not running | Start **MySQL** in XAMPP |
| MySQL will not start in XAMPP; the log says port **3306** is busy | Another MySQL (often the Windows service **MySQL80**) already uses that port | Open **Services** (Windows key → type `services`), find **MySQL80**, click **Stop** (and set it to *Manual*), then start MySQL in XAMPP again |
| Every request says `{{base_url}}` or "Invalid URL" | No environment chosen | Top-right dropdown → **PMS Local** |
| Everything after login gives `401` | No login cookie: Login failed or was skipped, or cookies were cleared | Run **01 → Login** again. Check the password in the environment. Look under **Cookies** for `PMS_SESSION` on `localhost` |
| *Login* gives `401` | Wrong password in the environment | Put your real owner password in **PMS Local → password**, click **Save** |
| *Login* gives `429` | Five wrong passwords in a row lock the login for 5 minutes | Wait 5 minutes, fix the password, try again |
| `415 Requests must be sent as JSON` on your own request | The Body is not raw JSON | **Body → raw → JSON**; also check the header `Content-Type: application/json` |
| `400 Invalid JSON payload` | A typo in the JSON (missing comma or quote) | Fix the JSON; Postman underlines mistakes in red |
| A request in folder 05–11 fails with `404` or odd values | You ran a folder on its own, so the values it needs from earlier folders are empty | Run the collection from the start (Step 4), or start with folder 01 by hand |
| Category or item requests give `500` mentioning `code_prefix` or `fn_next_item_code` | `09_item_code_automation.sql` was not loaded | Do Step 0, part 3 |
| A `→ 409` request is green | That is correct — the rule refused the wrong action on purpose | Nothing to fix |
