/* PMS — Payments: record payment against unpaid deliveries + filtered,
   paged history */
(async () => {
  UI.shell('payments', 'Payments');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const COLS = 7;

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Record payment</h2></div>
      <div class="card-body">
        <form id="pmForm" autocomplete="off" novalidate>
          <div class="field" style="max-width:460px">
            <label class="fl" for="pmDel">Delivery (unpaid only) ${REQ}</label>
            <select id="pmDel"><option value="">Loading…</option></select>
            <div class="hint">Only deliveries with an outstanding balance are listed.</div>
          </div>
          <div style="margin:8px 0 16px;display:none" id="pmMetaBox">
            <div class="meta-grid" style="max-width:560px" id="pmMeta"></div>
          </div>
          <div class="form-grid" style="max-width:640px">
            <div class="field"><label class="fl" for="pmAmt">Amount ${REQ}</label>
              <input type="number" id="pmAmt" min="0.01" step="0.01" placeholder="0.00"></div>
            <div class="field"><label class="fl" for="pmDate">Payment date ${REQ}</label>
              <input type="date" id="pmDate" value="${UI.today()}"></div>
            <div class="field"><label class="fl" for="pmMethod">Method ${REQ}</label>
              <select id="pmMethod">
                <option value="CASH">CASH</option>
                <option value="CHECK">CHECK</option>
                <option value="BANK TRANSFER">BANK TRANSFER</option>
                <option value="OTHER">OTHER</option>
              </select></div>
            <div class="field"><label class="fl" for="pmRef">Reference no ${OPT}</label>
              <input type="text" id="pmRef" maxlength="100" placeholder="Check / transfer no."></div>
          </div>
          <div class="field" style="max-width:640px"><label class="fl" for="pmRemarks">Remarks ${OPT}</label>
            <textarea id="pmRemarks" rows="2" maxlength="255"></textarea></div>
          <div class="field-err" id="pmErr"></div>
          <button class="btn primary" id="pmSubmit" type="submit">Record Payment</button>
        </form>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Payment history</h2></div>
      <div class="toolbar">
        <div style="flex:1;min-width:200px">
          <label class="fl" for="phSearch">Search ${OPT}</label>
          <input type="search" id="phSearch" placeholder="Receipt no, customer, reference or remarks…">
        </div>
        <div class="col" style="width:160px">
          <label class="fl" for="phMethod">Method ${OPT}</label>
          <select id="phMethod">
            <option value="">All</option>
            <option value="CASH">CASH</option>
            <option value="CHECK">CHECK</option>
            <option value="BANK TRANSFER">BANK TRANSFER</option>
            <option value="OTHER">OTHER</option>
          </select>
        </div>
        <div class="col"><label class="fl" for="phFrom">From ${OPT}</label><input type="date" id="phFrom"></div>
        <div class="col"><label class="fl" for="phTo">To ${OPT}</label><input type="date" id="phTo"></div>
      </div>
      <div class="card-body flush"><div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th>Date</th><th>Receipt no</th><th>Customer</th><th class="num">Amount</th>
            <th>Method</th><th>Reference</th><th>Remarks</th>
          </tr></thead>
          <tbody id="pmRows">${UI.emptyRow(COLS, 'Loading…')}</tbody>
        </table>
      </div></div>
      <div id="phPager"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const sel = $('pmDel'), metaBox = $('pmMetaBox'), meta = $('pmMeta');
  const amtEl = $('pmAmt'), dateEl = $('pmDate'), methodEl = $('pmMethod');
  const refEl = $('pmRef'), remEl = $('pmRemarks'), errEl = $('pmErr');
  const submitBtn = $('pmSubmit');
  const tbody = $('pmRows');

  let unpaid = [];
  const mv = (l, v) => `<div><div class="lbl">${l}</div><div class="val">${UI.esc(v)}</div></div>`;
  const current = () => unpaid.find(x => Number(x.delivery_id) === Number(sel.value));

  async function loadUnpaid() {
    try {
      unpaid = UI.rows(await wb.get('deliveries.php?unpaid=1&mode=options'));
      sel.innerHTML = '<option value="">— select delivery —</option>' + unpaid.map(d =>
        `<option value="${Number(d.delivery_id)}">${UI.esc(d.receipt_no ?? '')} — ${UI.esc(d.customer_name ?? '—')} — balance ${UI.money(d.balance)}</option>`
      ).join('');
      if (!unpaid.length) sel.innerHTML = '<option value="">— no unpaid deliveries —</option>';
      metaBox.style.display = 'none';
      amtEl.value = '';
    } catch (ex) {
      UI.toast(ex.message, 'err');
      sel.innerHTML = '<option value="">— load failed —</option>';
    }
  }

  sel.addEventListener('change', () => {
    errEl.textContent = '';
    const d = current();
    if (!d) { metaBox.style.display = 'none'; amtEl.value = ''; return; }
    amtEl.value = Number(d.balance || 0).toFixed(2);
    amtEl.max = Number(d.balance || 0).toFixed(2);
    metaBox.style.display = '';
    meta.innerHTML =
      mv('Customer', d.customer_name ?? '—') +
      mv('Total', UI.money(d.total_amount)) +
      mv('Paid', UI.money(d.total_paid)) +
      mv('Balance', UI.money(d.balance)) +
      mv('Status', d.payment_status ?? '—');
  });

  /* Amount: positive, at most 2 decimals, not more than the balance */
  function checkAmount(raw, balance) {
    const s = String(raw).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return 'Amount must be a number with at most 2 decimals.';
    const n = Number(s);
    if (n <= 0) return 'Amount must be greater than 0.';
    if (Math.round(n * 100) > Math.round(Number(balance) * 100)) return `Amount cannot be more than the balance of ${UI.money(balance)}.`;
    return '';
  }

  $('pmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.textContent = '';
    const d = current();
    if (!d) { errEl.textContent = 'Choose a delivery.'; return; }
    const msg = checkAmount(amtEl.value, d.balance);
    if (msg) { errEl.textContent = msg; amtEl.focus(); return; }
    if (!dateEl.value) { errEl.textContent = 'Payment date is required.'; return; }
    submitBtn.disabled = true;
    try {
      await wb.post('payments.php', {
        delivery_id: Number(d.delivery_id),
        amount: Number(amtEl.value),
        payment_date: dateEl.value,
        method: methodEl.value,
        reference_no: refEl.value.trim() || null,
        remarks: remEl.value.trim() || null
      });
      UI.toast('Payment recorded');
      refEl.value = '';
      remEl.value = '';
      await loadUnpaid();
      hist.page = 1;
      await loadHistory();
    } catch (ex) {
      errEl.textContent = ex.message; /* 409 overpay / cancelled delivery */
    } finally { submitBtn.disabled = false; }
  });

  /* ---- History: search, method, dates and pages on the server ---- */
  const hist = { page: 1, limit: 20 };
  let ctrl = null;

  async function loadHistory() {
    const from = $('phFrom').value, to = $('phTo').value;
    if (from && to && from > to) {
      tbody.innerHTML = UI.emptyRow(COLS, '"From" date must not be after "To" date.');
      $('phPager').innerHTML = '';
      return;
    }
    const p = new URLSearchParams({ page: hist.page, limit: hist.limit });
    const q = $('phSearch').value.trim();
    if (q) p.set('search', q);
    if ($('phMethod').value) p.set('method', $('phMethod').value);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    try {
      const r = await wb.get('payments.php?' + p.toString(), { signal: ctrl.signal });
      const rows = UI.rows(r);
      const filtered = q || $('phMethod').value || from || to;
      tbody.innerHTML = rows.length ? rows.map(x => `<tr>
        <td>${UI.date(x.payment_date)}</td>
        <td class="mono">${UI.esc(x.receipt_no ?? '—')}</td>
        <td>${UI.esc(x.customer_name ?? '—')}</td>
        <td class="num">${UI.money(x.amount)}</td>
        <td>${UI.esc(x.method ?? '—')}</td>
        <td>${UI.esc(x.reference_no ?? '—')}</td>
        <td>${UI.esc(x.remarks ?? '—')}</td>
      </tr>`).join('') : UI.emptyRow(COLS, filtered ? 'No payments match these filters.' : 'No payments recorded yet.');
      UI.pagination('phPager', r.pagination, (page, limit) => { hist.page = page; hist.limit = limit; loadHistory(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      tbody.innerHTML = UI.emptyRow(COLS, 'Could not load payment history.');
    }
  }

  const reset = () => { hist.page = 1; loadHistory(); };
  $('phSearch').addEventListener('input', UI.debounce(reset, 300));
  ['phMethod', 'phFrom', 'phTo'].forEach(id => $(id).addEventListener('change', reset));

  await loadUnpaid();
  await loadHistory();
})();
