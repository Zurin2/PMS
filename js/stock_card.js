/* PMS — Stock Card: item picker + ledger, newest dates first, with
   running balances worked out oldest-first on the server */
(async () => {
  UI.shell('stock_card', 'Stock Card');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const COLS = 5;

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="toolbar no-print" style="align-items:flex-end">
        <div style="flex:1;min-width:260px;max-width:420px">
          <label class="fl" for="scItem">Item ${REQ}</label>
          <select id="scItem"><option value="">— loading —</option></select>
        </div>
        <div class="col"><label class="fl" for="scFrom">From ${OPT}</label><input type="date" id="scFrom"></div>
        <div class="col"><label class="fl" for="scTo">To ${OPT}</label><input type="date" id="scTo"></div>
        <div class="col narrow"><label class="fl" for="scType">Move type ${OPT}</label>
          <select id="scType"><option value="">All</option><option value="IN">IN</option><option value="OUT">OUT</option><option value="ADJ">ADJ</option></select></div>
        <button class="btn primary" id="scShow" type="button">Show Ledger</button>
      </div>
    </div>

    <div class="card" id="scMetaCard" style="margin-bottom:16px;display:none">
      <div class="card-body"><div class="meta-grid" id="scMeta"></div></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Ledger</h2>
        <input type="search" id="scSearch" placeholder="Search date, type, qty… (optional)" style="max-width:240px" aria-label="Search ledger">
        <span class="grow"></span><span class="hint">Newest first · balance after each movement</span></div>
      <div class="card-body flush"><div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th>Date</th><th>Type</th>
            <th class="num">Qty in</th><th class="num">Qty out</th><th class="num">Balance</th>
          </tr></thead>
          <tbody id="scRows">${UI.emptyRow(COLS, 'Select an item and click Show Ledger.')}</tbody>
        </table>
      </div></div>
      <div id="scPager"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const sel = $('scItem');
  const metaCard = $('scMetaCard');
  const meta = $('scMeta');
  const rowsEl = $('scRows');
  const showBtn = $('scShow');
  const state = { page: 1, limit: 25 };
  let ctrl = null;

  const mv = (l, v) => `<div><div class="lbl">${l}</div><div class="val">${UI.esc(v)}</div></div>`;

  async function loadPicker() {
    try {
      const r = await wb.get('stock_card.php');
      const items = Array.isArray(r) ? r : (r.items || []);
      sel.innerHTML = '<option value="">— choose item —</option>' + items.map(it =>
        `<option value="${Number(it.item_id)}">${UI.esc(it.item_code)} — ${UI.esc(it.name)} (${UI.qty(it.stock_on_hand)})</option>`
      ).join('');
    } catch (ex) { UI.toast(ex.message, 'err'); sel.innerHTML = '<option value="">— load failed —</option>'; }
  }

  async function show() {
    const id = sel.value;
    if (!id) { UI.toast('Choose an item first', 'warn'); return; }
    const from = $('scFrom').value;
    const to = $('scTo').value;
    if (from && to && from > to) { UI.toast('The From date must not be after the To date', 'warn'); return; }
    const p = new URLSearchParams({ item_id: id, page: state.page, limit: state.limit });
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if ($('scType').value) p.set('move_type', $('scType').value);
    const q = $('scSearch').value.trim();
    if (q) p.set('search', q);

    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    showBtn.disabled = true;
    rowsEl.innerHTML = UI.emptyRow(COLS, 'Loading ledger…');
    try {
      const r = await wb.get('stock_card.php?' + p.toString(), { signal: ctrl.signal });
      const it = r.item || {};
      metaCard.style.display = '';
      meta.innerHTML =
        mv('Code', it.item_code ?? '—') +
        mv('Name', it.name ?? '—') +
        mv('Category', it.category || '—') +
        mv('Unit', it.unit ?? '—') +
        mv('Stock on hand', UI.qty(it.stock_on_hand)) +
        mv(from ? 'Opening balance' : 'Opening balance (start)', UI.qty(r.opening_balance)) +
        mv('Closing balance', UI.qty(r.closing_balance));
      const entries = r.entries || [];
      rowsEl.innerHTML = entries.length ? entries.map(e => {
        const tone = e.move_type === 'IN' ? 'pos' : e.move_type === 'OUT' ? 'neg' : 'info';
        return `<tr>
          <td>${UI.date(e.move_date)}</td>
          <td>${UI.badge(e.move_type, tone)}</td>
          <td class="num">${e.qty_in ? UI.qty(e.qty_in) : ''}</td>
          <td class="num">${e.qty_out ? UI.qty(e.qty_out) : ''}</td>
          <td class="num"><strong>${UI.qty(e.balance)}</strong></td>
        </tr>`;
      }).join('') : UI.emptyRow(COLS, 'No movements recorded for this item with these filters.');
      UI.pagination($('scPager'), r.pagination, (page, limit) => { state.page = page; state.limit = limit; show(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      rowsEl.innerHTML = UI.emptyRow(COLS, 'Could not load ledger.');
    } finally { showBtn.disabled = false; }
  }

  const fresh = () => { state.page = 1; show(); };
  showBtn.addEventListener('click', fresh);
  sel.addEventListener('change', fresh);
  $('scType').addEventListener('change', () => { if (sel.value) fresh(); });
  $('scSearch').addEventListener('input', UI.debounce(() => { if (sel.value) fresh(); }, 300));
  await loadPicker();

  /* Deep link from the Items page: stock_card.html?item_id=N */
  const pre = new URLSearchParams(location.search).get('item_id');
  if (pre && [...sel.options].some(o => o.value === pre)) { sel.value = pre; fresh(); }
})();
