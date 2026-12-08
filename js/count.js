/* PMS — Physical Count: compare a counted quantity with the system quantity
   as of the count date, preview the variance, and browse past counts */
(async () => {
  UI.shell('count', 'Physical Count');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const COLS = 6;

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Record physical count</h2></div>
      <form class="card-body" id="ctForm" autocomplete="off" novalidate>
        <div class="field" style="max-width:420px">
          <label class="fl" for="ctItem">Item ${REQ}</label>
          <select id="ctItem"><option value="">— loading —</option></select>
        </div>
        <div class="form-grid" style="max-width:640px">
          <div class="field"><label class="fl" for="ctCounted">Counted quantity ${REQ}</label>
            <input type="number" id="ctCounted" min="0" step="1" placeholder="0"></div>
          <div class="field"><label class="fl" for="ctDate">Adjust date ${REQ}</label>
            <input type="date" id="ctDate" value="${UI.today()}"></div>
        </div>
        <div id="ctMetaBox" style="display:none;margin:0 0 16px">
          <div class="meta-grid" style="max-width:560px" id="ctMeta"></div>
          <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:12px">
            <div class="kpi" style="min-width:200px">
              <div class="kpi-label">System qty <span id="ctAsOf"></span></div>
              <div class="kpi-value" id="ctSysQty">0</div>
            </div>
            <div class="kpi" style="min-width:200px">
              <div class="kpi-label">Projected variance</div>
              <div class="kpi-value" id="ctVar">—</div>
            </div>
          </div>
        </div>
        <div class="field" style="max-width:640px"><label class="fl" for="ctReason">Reason ${OPT}</label>
          <input type="text" id="ctReason" maxlength="255" placeholder="e.g. damaged, expired, miscount"></div>
        <div class="field-err" id="ctErr"></div>
        <button class="btn primary" id="ctSubmit" type="submit">Record Count</button>
      </form>
    </div>

    <div class="card">
      <div class="card-head"><h2>Recent adjustments</h2></div>
      <div class="toolbar inline-form">
        <div class="col" style="width:230px"><input type="search" id="ctSearch" placeholder="Search code, item, reason…" aria-label="Search adjustments"></div>
        <div class="col"><input type="date" id="ctFrom" aria-label="From date" title="From"></div>
        <div class="col"><input type="date" id="ctTo" aria-label="To date" title="To"></div>
      </div>
      <div class="card-body flush"><div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th>Date</th><th>Item</th><th class="num">System qty</th><th class="num">Counted qty</th>
            <th>Variance</th><th>Reason</th>
          </tr></thead>
          <tbody id="ctRows">${UI.emptyRow(COLS, 'Loading…')}</tbody>
        </table>
      </div></div>
      <div id="ctPager"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const sel = $('ctItem');
  const countedEl = $('ctCounted');
  const dateEl = $('ctDate');
  const tbody = $('ctRows');
  const itemsById = new Map();
  let systemQty = null;

  const mv = (l, v) => `<div><div class="lbl">${l}</div><div class="val">${UI.esc(v)}</div></div>`;

  function varBadge(v) {
    const n = Number(v || 0);
    if (n > 0) return UI.badge(`+${UI.qty(n)} OVER`, 'pos');
    if (n < 0) return UI.badge(`${UI.qty(n)} SHORT`, 'neg');
    return UI.badge('MATCHED', 'mute');
  }

  async function loadItems() {
    const current = sel.value;
    try {
      const items = UI.rows(await wb.get('items.php?mode=options&status=ACTIVE'));
      itemsById.clear();
      items.forEach(i => itemsById.set(Number(i.item_id), i));
      sel.innerHTML = '<option value="">— choose item —</option>' + items.map(i =>
        `<option value="${Number(i.item_id)}">${UI.esc(i.item_code)} — ${UI.esc(i.name)} (on hand today ${UI.qty(i.stock_on_hand)})</option>`
      ).join('');
      if (current) sel.value = current;
    } catch (ex) {
      UI.toast(ex.message, 'err');
      sel.innerHTML = '<option value="">— load failed —</option>';
    }
  }

  /* System qty as of the chosen date (not today), straight from the ledger */
  let balReq = 0;
  async function refreshBalance() {
    const it = itemsById.get(Number(sel.value));
    if (!it) { $('ctMetaBox').style.display = 'none'; systemQty = null; return; }
    $('ctMetaBox').style.display = '';
    $('ctMeta').innerHTML = mv('Code', it.item_code ?? '—') + mv('Name', it.name ?? '—') + mv('Unit', it.unit ?? '—');
    const date = dateEl.value;
    if (!date) { $('ctSysQty').textContent = '—'; $('ctAsOf').textContent = ''; systemQty = null; projectVariance(); return; }
    const mine = ++balReq;
    $('ctSysQty').textContent = '…';
    try {
      const r = await wb.get(`adjustments.php?action=balance&item_id=${Number(it.item_id)}&date=${encodeURIComponent(date)}`);
      if (mine !== balReq) return;
      systemQty = Number(r.system_qty);
      $('ctSysQty').textContent = UI.qty(systemQty);
      $('ctAsOf').textContent = `as of ${UI.date(date)}`;
    } catch (ex) {
      if (mine !== balReq) return;
      systemQty = null;
      $('ctSysQty').textContent = '—';
      UI.toast(ex.message, 'err');
    }
    projectVariance();
  }

  function projectVariance() {
    const raw = countedEl.value.trim();
    $('ctVar').innerHTML = (systemQty === null || raw === '' || !/^\d+$/.test(raw))
      ? '—' : varBadge(Number(raw) - systemQty);
  }

  sel.addEventListener('change', refreshBalance);
  dateEl.addEventListener('change', refreshBalance);
  countedEl.addEventListener('input', projectVariance);

  $('ctForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('ctErr');
    err.textContent = '';
    const item_id = Number(sel.value);
    if (!item_id) { err.textContent = 'Choose an item.'; return; }
    const counted = countedEl.value.trim();
    if (!/^\d+$/.test(counted)) { err.textContent = 'Counted quantity must be a whole number, 0 or more.'; return; }
    const adjust_date = dateEl.value;
    if (!adjust_date) { err.textContent = 'Adjust date is required.'; return; }
    const btn = $('ctSubmit');
    btn.disabled = true;
    try {
      const r = await wb.post('adjustments.php', {
        item_id,
        counted_quantity: Number(counted),
        adjust_date,
        reason: $('ctReason').value.trim() || null
      });
      UI.toast(`Count recorded (variance ${r.variance > 0 ? '+' : ''}${UI.qty(r.variance)})`);
      countedEl.value = '';
      $('ctReason').value = '';
      state.page = 1;
      await Promise.all([loadAdjustments(), loadItems()]);
      await refreshBalance();
    } catch (ex) {
      err.textContent = ex.message;
    } finally { btn.disabled = false; }
  });

  /* ---------- history (server search + dates + pages) ---------- */
  const state = { page: 1, limit: 20 };
  let ctrl = null;

  async function loadAdjustments() {
    const from = $('ctFrom').value;
    const to = $('ctTo').value;
    if (from && to && from > to) {
      tbody.innerHTML = UI.emptyRow(COLS, 'The From date must not be after the To date.');
      UI.pagination('ctPager', null);
      return;
    }
    const p = new URLSearchParams({ page: state.page, limit: state.limit });
    const q = $('ctSearch').value.trim();
    if (q) p.set('search', q);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    try {
      const r = await wb.get('adjustments.php?' + p.toString(), { signal: ctrl.signal });
      const rows = UI.rows(r);
      tbody.innerHTML = rows.length ? rows.map(a => `<tr>
        <td>${UI.date(a.adjust_date)}</td>
        <td>${UI.esc(a.item_code ?? '')} — ${UI.esc(a.name ?? '')}</td>
        <td class="num">${UI.qty(a.system_qty)}</td>
        <td class="num">${UI.qty(a.counted_qty)}</td>
        <td>${varBadge(a.variance)}</td>
        <td>${UI.esc(a.reason ?? '—')}</td>
      </tr>`).join('') : UI.emptyRow(COLS, q || from || to ? 'No adjustments match these filters.' : 'No adjustments recorded yet.');
      UI.pagination('ctPager', r.pagination, (page, limit) => { state.page = page; state.limit = limit; loadAdjustments(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      tbody.innerHTML = UI.emptyRow(COLS, 'Could not load adjustments.');
    }
  }
  const reset = () => { state.page = 1; loadAdjustments(); };
  $('ctSearch').addEventListener('input', UI.debounce(reset, 300));
  $('ctFrom').addEventListener('change', reset);
  $('ctTo').addEventListener('change', reset);

  await loadItems();
  await loadAdjustments();
})();
