# PMS API smoke tests (Windows PowerShell 5.1 + curl.exe)
# Usage: powershell -ExecutionPolicy Bypass -File scripts\smoke.ps1
# Temporarily swaps the owner password (original hash restored in finally).
# Every run makes its own test records (names start with "Zz Smoke").
$ErrorActionPreference = 'Stop'
$PHP  = 'C:\xampp\php\php.exe'
$ROOT = 'C:\xampp\htdocs\PMS'
$BASE = 'http://localhost/PMS/api'
$TMP  = [System.IO.Path]::GetTempPath()
$JAR  = Join-Path $TMP 'pms_cookies.txt'
$BODYFILE = Join-Path $TMP 'pms_body.json'
$OUTFILE  = Join-Path $TMP 'pms_out.txt'

$script:pass = 0; $script:fail = 0
function Check($name, $ok, $detail = '') {
    if ($ok) { $script:pass++ }
    else { $script:fail++; Write-Host "FAIL $name $detail" -ForegroundColor Red }
}
# Call: returns @{ code; text; json }
function Call($method, $url, $body = $null, $ctype = 'application/json') {
    $ca = @('-s', '-o', $OUTFILE, '-w', '%{http_code}', '-X', $method, '-b', $JAR, '-c', $JAR)
    if ($null -ne $body) {
        [IO.File]::WriteAllText($BODYFILE, $body)
        $ca += '-H'; $ca += "Content-Type: $ctype"; $ca += '--data-binary'; $ca += "@$BODYFILE"
    }
    $code = [int](& curl.exe @ca "$BASE/$url")
    $text = if (Test-Path $OUTFILE) { [IO.File]::ReadAllText($OUTFILE) } else { '' }
    Remove-Item $BODYFILE, $OUTFILE -ErrorAction SilentlyContinue
    $json = $null
    if ($text -and ($text.TrimStart().StartsWith('{') -or $text.TrimStart().StartsWith('['))) {
        try { $json = $text | ConvertFrom-Json } catch { $json = $null }
    }
    return @{ code = $code; text = $text; json = $json }
}
function Is($name, $r, $want) { Check $name ($r.code -eq $want) "-> got $($r.code), want $want $($r.text.Substring(0, [Math]::Min(160, $r.text.Length)))" }
function Paged($name, $r) {
    $p = $r.json.pagination
    Check "$name paged" ($r.code -eq 200 -and $null -ne $p -and $null -ne $p.total_pages -and $null -ne $p.has_next) "-> $($r.code)"
}

& $PHP "$ROOT\scripts\_pw.php" set | Out-Null
try {
    $TS = (Get-Date -Format 'HHmmssff').Substring(0, 7)

    # ---- auth & request guards ----
    Remove-Item $JAR -ErrorAction SilentlyContinue
    Is 'options 204'        (Call 'OPTIONS' 'items.php') 204
    Is 'not json 415'       (Call 'POST' 'auth.php' 'username=owner' 'text/plain') 415
    $r = Call 'POST' 'auth.php' '{"username": "owner",'
    Is 'broken json 400' $r 400
    Check 'broken json message' ($r.json.error -eq 'Invalid JSON payload')
    Is 'unauth items 401'   (Call 'GET' 'items.php') 401
    Is 'wrong creds 401'    (Call 'POST' 'auth.php' '{"username":"owner","password":"wrong"}') 401
    Is 'login 200'          (Call 'POST' 'auth.php' '{"username":"owner","password":"pms-test-2026"}') 200
    Is 'me 200'             (Call 'GET' 'auth.php?action=me') 200

    # ---- categories ----
    Paged 'categories list' (Call 'GET' 'categories.php?page=1&limit=5')
    $r = Call 'POST' 'categories.php' ('{"name":"Zz Smoke ' + $TS + '","description":"smoke test"}')
    Is 'category create 201' $r 201
    $CAT = $r.json.category_id; $PFX = $r.json.code_prefix
    Check 'category auto prefix' ($PFX -match '^[A-Z0-9]{2,10}$') "-> [$PFX]"
    $r = Call 'POST' 'categories.php' ('{"name":"Zz Smoke Spare ' + $TS + '","code_prefix":"s' + $TS + '"}')
    Is 'category custom prefix 201' $r 201
    $CAT2 = $r.json.category_id
    Check 'category prefix upper' ($r.json.code_prefix -ceq ('S' + $TS))
    Is 'category dup prefix 409' (Call 'POST' 'categories.php' ('{"name":"Zz Smoke Dup ' + $TS + '","code_prefix":"S' + $TS + '"}')) 409
    Is 'category update 200' (Call 'PUT' "categories.php?id=$CAT2" '{"name":"Zz Smoke Spare B","description":"changed"}') 200
    Is 'category delete unused 200' (Call 'DELETE' "categories.php?id=$CAT2") 200

    # ---- items: automatic codes ----
    $r = Call 'GET' "items.php?action=next_code&category_id=$CAT"
    Check 'next code PREFIX-0001' ($r.json.next_code -eq "$PFX-0001") "-> [$($r.json.next_code)]"
    $r = Call 'POST' 'items.php' ('{"category_id":' + $CAT + ',"name":"Zz Smoke Pen ' + $TS + '","unit":"pc","unit_price":12.50,"low_stock_level":5}')
    Is 'item auto code 201' $r 201
    $IT = $r.json.item_id; $CODE = $r.json.item_code
    Check 'item auto code format' ($CODE -eq "$PFX-0001") "-> [$CODE]"
    $r = Call 'POST' 'items.php' ('{"category_id":' + $CAT + ',"item_code":"t-' + $TS + '","name":"Zz Smoke Box ' + $TS + '","unit":"box","unit_price":20}')
    Is 'item custom code 201' $r 201
    $IT2 = $r.json.item_id
    Check 'item custom code upper' ($r.json.item_code -ceq ('T-' + $TS))
    Is 'item dup code 409'   (Call 'POST' 'items.php' ('{"category_id":' + $CAT + ',"item_code":"T-' + $TS + '","name":"Zz Dup","unit":"pc","unit_price":1}')) 409
    Is 'item price 3 dp 400' (Call 'POST' 'items.php' ('{"category_id":' + $CAT + ',"name":"Zz Bad","unit":"pc","unit_price":1.234}')) 400
    Is 'item price update 200' (Call 'PUT' "items.php?id=$IT" '{"unit_price":13.00}') 200
    Is 'item code locked 400'  (Call 'PUT' "items.php?id=$IT" '{"item_code":"X-1"}') 400
    $r = Call 'GET' "items.php?id=$IT"
    Check 'price history logged' ($r.json.price_history.Count -ge 2)
    Check 'price is a number' ($r.json.unit_price -is [double] -or $r.json.unit_price -is [decimal] -or $r.json.unit_price -is [int])
    Is 'item archive 200' (Call 'PUT' "items.php?id=$IT2" '{"status":"ARCHIVED"}') 200
    Is 'item restore 200' (Call 'PUT' "items.php?id=$IT2" '{"status":"ACTIVE"}') 200
    Check 'status history logged' ((Call 'GET' "items.php?id=$IT2").json.status_history.Count -ge 2)
    $r = Call 'GET' "items.php?category=$CAT&page=1&limit=10"
    Paged 'items list' $r
    Check 'items category filter' ($r.json.pagination.total -eq 2)
    Check 'items search' ((Call 'GET' "items.php?search=$CODE").json.data[0].item_id -eq $IT)

    # ---- stock in: single + cart ----
    $r = Call 'POST' 'stock_in.php' ('{"item_id":' + $IT + ',"quantity":20,"date_received":"2026-11-04","remarks":"smoke single"}')
    Is 'stock in single 201' $r 201
    Check 'stock in soh 20' ($r.json.stock_on_hand -eq 20)
    $r = Call 'POST' 'stock_in.php' ('{"date_received":"2026-11-05","remarks":"smoke cart","items":[{"item_id":' + $IT + ',"quantity":5},{"item_id":' + $IT2 + ',"quantity":10,"remarks":"line"}]}')
    Is 'stock in cart 201' $r 201
    Check 'stock in cart count 2' ($r.json.count -eq 2)
    Check 'stock in cart soh' ($r.json.items[0].stock_on_hand -eq 25 -and $r.json.items[1].stock_on_hand -eq 10)
    $SI2 = $r.json.items[1].stock_in_id
    Is 'stock in cart dup 400' (Call 'POST' 'stock_in.php' ('{"date_received":"2026-11-05","items":[{"item_id":' + $IT + ',"quantity":1},{"item_id":' + $IT + ',"quantity":1}]}')) 400
    $r = Call 'GET' "stock_in.php?item_id=$IT"
    Paged 'stock in list' $r
    Check 'stock in rows have names' (@($r.json.data | Where-Object { -not $_.name -or -not $_.item_code }).Count -eq 0)
    Check 'stock in newest first' ($r.json.data[0].date_received -ge $r.json.data[1].date_received)

    # ---- stock card: newest first ----
    $r = Call 'GET' "stock_card.php?item_id=$IT"
    Check 'stock card category' ([bool]$r.json.item.category)
    Check 'stock card closing 25' ($r.json.closing_balance -eq 25)
    Check 'stock card newest first' ($r.json.entries[0].move_date -ge $r.json.entries[-1].move_date -and $r.json.entries[0].balance -eq 25)
    Is 'stock card bad date 400' (Call 'GET' "stock_card.php?item_id=$IT&from=2026-13-01") 400
    Is 'stock card from>to 400'  (Call 'GET' "stock_card.php?item_id=$IT&from=2026-12-31&to=2026-01-01") 400

    # ---- customers ----
    $r = Call 'POST' 'customers.php' ('{"name":"Zz Smoke School ' + $TS + '","address":"Test St","customer_type":"SCHOOL","school_level":"ELEMENTARY","contacts":[{"contact_type":"MOBILE","contact_value":"0917' + $TS + '"},{"contact_type":"MOBILE","contact_value":"0917' + $TS + '"}]}')
    Is 'customer school 201' $r 201
    $SCH = $r.json.customer_id
    Check 'customer contacts deduped' ($r.json.contacts_saved -eq 1)
    $r = Call 'POST' 'customers.php' ('{"name":"Zz Smoke Office ' + $TS + '","address":"Test St","customer_type":"OFFICE","office_type":"GOVERNMENT"}')
    Is 'customer office 201' $r 201
    $OFF = $r.json.customer_id
    $r = Call 'GET' "customers.php?search=0917$TS"
    Paged 'customers search' $r
    Check 'customers search by contact' ($r.json.data[0].customer_id -eq $SCH)
    Check 'customer outstanding 0' ((Call 'GET' "customers.php?id=$SCH").json.outstanding -eq 0)

    # ---- deliveries: exact stock reduction ----
    Is 'insufficient stock 409' (Call 'POST' 'deliveries.php' ('{"customer_id":' + $SCH + ',"delivery_date":"2026-11-06","order_type":"DIRECT","po_number":"PO-S' + $TS + '","po_date":"2026-11-06","items":[{"item_id":' + $IT + ',"quantity":999,"unit_price":12.50}]}')) 409
    $r = Call 'POST' 'deliveries.php' ('{"customer_id":' + $SCH + ',"delivery_date":"2026-11-06","order_type":"DIRECT","po_number":"PO-S' + $TS + '","po_date":"2026-11-06","items":[{"item_id":' + $IT + ',"quantity":3,"unit_price":12.50},{"item_id":' + $IT2 + ',"quantity":2,"unit_price":20}]}')
    Is 'delivery direct 201' $r 201
    $DEL = $r.json.delivery_id
    Check 'delivery stock_updates 22' ($r.json.stock_updates[0].remaining_stock -eq 22)
    Check 'item soh 22 after delivery' ((Call 'GET' "items.php?id=$IT").json.stock_on_hand -eq 22)
    $r = Call 'POST' 'deliveries.php' ('{"customer_id":' + $OFF + ',"delivery_date":"2026-11-06","order_type":"BIDDING","bid_ref_no":"BID-S' + $TS + '","delivery_deadline":"2026-11-30","items":[{"item_id":' + $IT + ',"quantity":2,"unit_price":12.50}]}')
    Is 'delivery bidding office 201' $r 201
    $BID = $r.json.delivery_id
    Is 'bidding for school 409' (Call 'POST' 'deliveries.php' ('{"customer_id":' + $SCH + ',"delivery_date":"2026-11-06","order_type":"BIDDING","bid_ref_no":"BID-X' + $TS + '","delivery_deadline":"2026-11-30","items":[{"item_id":' + $IT + ',"quantity":1,"unit_price":12.50}]}')) 409
    Is 'office to school 409' (Call 'PUT' "customers.php?id=$OFF" ('{"name":"Zz Smoke Office ' + $TS + '","address":"Test St","customer_type":"SCHOOL","school_level":"COLLEGE"}')) 409
    Is 'stock in delete guard 409' (Call 'DELETE' "stock_in.php?id=$SI2") 409
    Is 'stock in shrink guard 409' (Call 'PUT' "stock_in.php?id=$SI2" '{"quantity":1}') 409
    $r = Call 'GET' "deliveries.php?search=PO-S$TS"
    Check 'delivery search + unpaid badge' ($r.json.pagination.total -eq 1 -and $r.json.data[0].payment_status -eq 'UNPAID')

    # ---- receipt headers ----
    $r = Call 'GET' "receipt.php?id=$DEL"
    Is 'receipt html 200' $r 200
    Check 'receipt shows PO' ($r.text.Contains("PO-S$TS"))
    Check 'receipt no php warnings' (-not ($r.text -match 'Warning:|Notice:|Deprecated:|Fatal error'))
    Check 'receipt shows bid ref' ((Call 'GET' "receipt.php?id=$BID").text.Contains("BID-S$TS"))

    # ---- payments ----
    Is 'overpay 409'      (Call 'POST' 'payments.php' ('{"delivery_id":' + $DEL + ',"amount":999,"payment_date":"2026-11-07","method":"CASH"}')) 409
    Is 'payment 3 dp 400' (Call 'POST' 'payments.php' ('{"delivery_id":' + $DEL + ',"amount":1.234,"payment_date":"2026-11-07","method":"CASH"}')) 400
    $r = Call 'POST' 'payments.php' ('{"delivery_id":' + $DEL + ',"amount":20.25,"payment_date":"2026-11-07","method":"CASH"}')
    Is 'payment 201' $r 201
    Check 'payment remaining 57.25' ($r.json.remaining_balance -eq 57.25)
    $r = Call 'GET' "payments.php?delivery_id=$DEL&method=CASH"
    Paged 'payments list' $r
    Check 'payments amount number' ($r.json.data[0].amount -eq 20.25)
    Is 'cancel paid 409' (Call 'PUT' "deliveries.php?id=$DEL" '{"status":"CANCELLED"}') 409

    # ---- physical count ----
    Check 'balance as of date 20' ((Call 'GET' "adjustments.php?action=balance&item_id=$IT&date=2026-11-04").json.system_qty -eq 20)
    $r = Call 'POST' 'adjustments.php' ('{"item_id":' + $IT + ',"counted_quantity":19,"adjust_date":"2026-11-08","reason":"count test"}')
    Is 'adjustment 201' $r 201
    Check 'adjustment variance -1' ($r.json.variance -eq -1 -and $r.json.system_qty -eq 20)
    Is 'backdated count guard 409' (Call 'POST' 'adjustments.php' ('{"item_id":' + $IT2 + ',"counted_quantity":0,"adjust_date":"2026-11-05"}')) 409
    Is 'archive for count 200' (Call 'PUT' "items.php?id=$IT2" '{"status":"ARCHIVED"}') 200
    Is 'count archived 409'    (Call 'POST' 'adjustments.php' ('{"item_id":' + $IT2 + ',"counted_quantity":8,"adjust_date":"2026-11-08"}')) 409
    Is 'restore after count 200' (Call 'PUT' "items.php?id=$IT2" '{"status":"ACTIVE"}') 200
    Check 'stock card soh 19' ((Call 'GET' "stock_card.php?item_id=$IT").json.closing_balance -eq 19)

    # ---- dashboard & reports ----
    $r = Call 'GET' 'dashboard.php'
    Is 'dashboard 200' $r 200
    Check 'dashboard 6 months' ($r.json.revenue_trend.Count -eq 6)
    Check 'dashboard cancelled count' ($null -ne $r.json.cancelled_this_year)
    $r = Call 'GET' 'reports.php?report=matrix&from=2026-01-01&to=2026-12-31&limit=all'
    Is 'reports matrix 200' $r 200
    $t = $r.json.totals
    Check 'matrix totals add up' ($t.beginning + $t.in_qty - $t.out_qty + $t.adj -eq $t.ending)
    Check 'matrix all rows' ($r.json.data.Count -eq $r.json.pagination.total)
    $r = Call 'GET' "reports.php?report=matrix&from=2026-01-01&to=2026-12-31&category=$CAT&search=$CODE"
    Check 'matrix test item 25/5/-1/19' ($r.json.data[0].in_qty -eq 25 -and $r.json.data[0].out_qty -eq 5 -and $r.json.data[0].adj -eq -1 -and $r.json.data[0].ending -eq 19)
    $r = Call 'GET' 'reports.php?report=summary&from=2026-01-01&to=2026-12-31'
    Check 'summary cancelled_count' ($r.code -eq 200 -and $null -ne $r.json.cancelled_count)
    $r = Call 'GET' 'reports.php?report=revenue&from=2026-01-01&to=2026-12-31'
    Check 'revenue 12 months' ($r.code -eq 200 -and $r.json.Count -eq 12 -and $null -ne $r.json[0].total_deliveries)
    Is 'reports from>to 400' (Call 'GET' 'reports.php?report=summary&from=2026-12-31&to=2026-01-01') 400

    # ---- cancel & cleanup guards ----
    Is 'delete before cancel 409' (Call 'DELETE' "deliveries.php?id=$BID") 409
    Is 'cancel unpaid 200'        (Call 'PUT' "deliveries.php?id=$BID" '{"status":"CANCELLED"}') 200
    Check 'stock restored 21'     ((Call 'GET' "items.php?id=$IT").json.stock_on_hand -eq 21)
    Is 'delete cancelled 200'     (Call 'DELETE' "deliveries.php?id=$BID") 200
    Is 'category in use 409'      (Call 'DELETE' "categories.php?id=$CAT") 409
    $r = Call 'DELETE' "items.php?id=$IT2"
    Check 'item with history archived' ($r.code -eq 200 -and $r.json.archived -eq $true)
    Is 'customer with deliveries 409' (Call 'DELETE' "customers.php?id=$SCH") 409
    Is 'logout 200'               (Call 'POST' 'auth.php?action=logout' '{}') 200
    Is 'me after logout 401'      (Call 'GET' 'auth.php?action=me') 401

    Write-Host ""
    Write-Host "RESULT: $script:pass passed / $script:fail failed"
}
finally {
    & $PHP "$ROOT\scripts\_pw.php" restore | Out-Null
    Remove-Item $JAR, $BODYFILE, $OUTFILE -ErrorAction SilentlyContinue
}
if ($script:fail -gt 0) { exit 1 }
