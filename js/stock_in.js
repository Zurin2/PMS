/* PMS — stock in: receive many items at once through a cart, plus a
   searchable, paged receipt log with safe edit and delete */
(async () => {
  UI.shell('stock_in', 'Stock In', 'Record received inventory');
  await UI.guard();

  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const LOG_COLS = 7;
  const CART_COLS = 6;

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Receive stock</h2><span class="grow"></span>
        <span class="hint">Add every item delivered by the supplier, then record them together.</span></div>
      <div class="card-body">
        <div class="form-grid" style="max-width:640px">
          <div class="field">
            <label class="fl" for="s-date">Date received ${REQ}</label>
            <input type="date" id="s-date" value="${UI.today()}" required>
          </div>
          <div class="field">
            <label class="fl" for="s-shared">Shared remarks ${OPT}</label>
            <input type="text" id="s-shared" maxlength="255" placeholder="e.g. supplier DR no. — applies to every line">
          </div>
        </div>
        <form id="adder" class="inline-form" autocomplete="off" novalidate>
          <div class="col" style="width:300px">
            <label class="fl" for="s-item">Item ${REQ}</label>
            <select id="s-item"><option value="">Loading…</option></select>
          </div>
          <div class="col narrow">
            <label class="fl" for="s-qty">Quantity ${REQ}</label>
            <input type="number" id="s-qty" min="1" step="1" placeholder="0">
          </div>
          <div class="col" style="width:230px">
            <label class="fl" for="s-remarks">Line remarks ${OPT}</label>
            <input type="text" id="s-remarks" maxlength="255" placeholder="only for this item">
          </div>
          <button class="btn" type="submit" id="s-add" style="margin-bottom:1px">+ Add to Cart</button>
        </form>
        <div class="field-err" id="s-err" style="margin-top:6px"></div>
      </div>
      <div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th>Item</th><th class="num">Current stock</th><th class="num" style="width:120px">Qty to add</th>
            <th class="num">Projected new stock</th><th>Remarks</th><th></th>
          </tr></thead>
          <tbody id="c-tbody">${UI.emptyRow(CART_COLS, 'Cart is empty. Pick an item and quantity, then click + Add to Cart.')}</tbody>
        </table>
      </div>
      <div class="cart-summary">
        <span id="c-summary">0 items · 0 total units</span>
        <span class="grow"></span>
        <button class="btn" type="button" id="c-clear">Clear cart</button>
        <button class="btn primary" type="button" id="c-save" disabled>Record Receive</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Receipt log</h2><span class="grow"></span></div>
      <div class="toolbar inline-form">
        <div class="col" style="width:230px"><input type="search" id="r-search" placeholder="Search code, item, category, remarks…" aria-label="Search receipts"></div>
        <div class="col"><input type="date" id="r-from" aria-label="From date" title="From"></div>
        <div class="col"><input type="date" id="r-to" aria-label="To date" title="To"></div>
      </div>
      <div class="tablewrap">
        <table class="grid">
          <thead>
            <tr><th>Date</th><th>Item code</th><th>Item name</th><th>Category</th><th class="num">Qty</th><th>Remarks</th><th></th></tr>
          </thead>
          <tbody id="r-tbody">${UI.emptyRow(LOG_COLS, 'Loading…')}</tbody>
        </table>
      </div>
      <div id="r-pager"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);

  /* ---------- items for the picker (ACTIVE only, with stock on hand) ---------- */
  const itemById = new Map();
  async function loadItems() {
    const keep = $('s-item').value;
    try {
      const items = UI.rows(await wb.get('items.php?mode=options&status=ACTIVE'));
      itemById.clear();
      items.forEach(it => itemById.set(Number(it.item_id), it));
      $('s-item').innerHTML = '<option value="">— select item —</option>' + items.map(it =>
        `<option value="${it.item_id}">${UI.esc(it.item_code)} — ${UI.esc(it.name)} (on hand ${UI.qty(it.stock_on_hand)} ${UI.esc(it.unit)})</option>`
      ).join('');
      UI.setSelectValue($('s-item'), keep);
    } catch (ex) {
      UI.toast(ex.message, 'err');
      $('s-item').innerHTML = '<option value="">— load failed —</option>';
    }
  }

  /* ---------- cart ---------- */
  const cart = []; // {item_id, quantity, remarks}

  function renderCart() {
    const tb = $('c-tbody');
    if (!cart.length) {
      tb.innerHTML = UI.emptyRow(CART_COLS, 'Cart is empty. Pick an item and quantity, then click + Add to Cart.');
    } else {
      tb.innerHTML = cart.map((l, i) => {
        const it = itemById.get(l.item_id) || {};
        const soh = Number(it.stock_on_hand || 0);
        return `<tr>
          <td><span class="mono">${UI.esc(it.item_code)}</span> — ${UI.esc(it.name)}</td>
          <td class="num">${UI.qty(soh)} ${UI.esc(it.unit || '')}</td>
          <td class="num"><input type="number" min="1" step="1" value="${l.quantity}" data-cqty="${i}" aria-label="Quantity to add" style="text-align:right"></td>
          <td class="num"><strong data-proj="${i}">${UI.qty(soh + l.quantity)}</strong></td>
          <td><input type="text" maxlength="255" value="${UI.esc(l.remarks)}" data-crem="${i}" placeholder="${UI.esc($('s-shared').value.trim() || 'optional')}" aria-label="Line remarks"></td>
          <td style="text-align:right"><button class="btn sm danger" type="button" data-crm="${i}" title="Remove from cart">Remove</button></td>
        </tr>`;
      }).join('');
    }
    summarize();
  }

  function summarize() {
    const units = cart.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
    $('c-summary').textContent = `${cart.length} item${cart.length === 1 ? '' : 's'} · ${UI.qty(units)} total units`;
    $('c-save').disabled = cart.length === 0;
  }

  $('adder').addEventListener('submit', (e) => {
    e.preventDefault();
    const err = $('s-err');
    err.textContent = '';
    const item_id = Number($('s-item').value);
    const qtyRaw = $('s-qty').value.trim();
    if (!item_id) { err.textContent = 'Choose an item.'; return; }
    if (!/^\d+$/.test(qtyRaw) || Number(qtyRaw) < 1) { err.textContent = 'Quantity must be a whole number of 1 or more.'; return; }
    const quantity = Number(qtyRaw);
    const remarks = $('s-remarks').value.trim();
    const existing = cart.find(l => l.item_id === item_id);
    if (existing) {
      existing.quantity += quantity;
      if (remarks) existing.remarks = remarks;
      UI.toast('Item already in cart — quantity added to its line', 'warn');
    } else {
      cart.push({ item_id, quantity, remarks });
    }
    renderCart();
    $('s-qty').value = '';
    $('s-remarks').value = '';
    $('s-item').value = '';
    $('s-item').focus();
  });

  $('c-tbody').addEventListener('input', (e) => {
    const qi = e.target.dataset.cqty;
    const ri = e.target.dataset.crem;
    if (qi !== undefined) {
      const l = cart[Number(qi)];
      const v = e.target.value.trim();
      l.quantity = /^\d+$/.test(v) ? Number(v) : 0;
      const it = itemById.get(l.item_id) || {};
      $('c-tbody').querySelector(`[data-proj="${qi}"]`).textContent = UI.qty(Number(it.stock_on_hand || 0) + l.quantity);
      summarize();
    } else if (ri !== undefined) {
      cart[Number(ri)].remarks = e.target.value;
    }
  });
  $('c-tbody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crm]');
    if (!b) return;
    cart.splice(Number(b.dataset.crm), 1);
    renderCart();
  });
  $('s-shared').addEventListener('input', () => {
    $('c-tbody').querySelectorAll('[data-crem]').forEach(inp => { inp.placeholder = $('s-shared').value.trim() || 'optional'; });
  });
  $('c-clear').addEventListener('click', async () => {
    if (!cart.length || !await UI.confirm('Remove every line from the cart?', { okLabel: 'Clear cart' })) return;
    cart.length = 0;
    renderCart();
  });

  $('c-save').addEventListener('click', async () => {
    const err = $('s-err');
    err.textContent = '';
    const date_received = $('s-date').value;
    if (!date_received) { err.textContent = 'Date received is required.'; $('s-date').focus(); return; }
    if (!cart.length) { err.textContent = 'Add at least one item to the cart.'; return; }
    const bad = cart.find(l => !(l.quantity >= 1));
    if (bad) { err.textContent = 'Every cart line needs a quantity of 1 or more.'; return; }

    const btn = $('c-save');
    btn.disabled = true;
    try {
      const r = await wb.post('stock_in.php', {
        date_received,
        remarks: $('s-shared').value.trim() || null,
        items: cart.map(l => ({ item_id: l.item_id, quantity: l.quantity, remarks: l.remarks.trim() || null }))
      });
      const units = cart.reduce((s, l) => s + l.quantity, 0);
      UI.toast(`Received ${r.count} item${r.count === 1 ? '' : 's'} (${UI.qty(units)} units)`);
      cart.length = 0;
      $('s-shared').value = '';
      await loadItems();
      renderCart();
      state.page = 1;
      await loadReceipts();
    } catch (ex) {
      err.textContent = ex.message;
      summarize();
    }
  });

  /* ---------- receipt log (server search + pages) ---------- */
  const state = { page: 1, limit: 20, rows: [] };
  let ctrl = null;

  async function loadReceipts() {
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const from = $('r-from').value;
    const to = $('r-to').value;
    if (from && to && from > to) {
      $('r-tbody').innerHTML = UI.emptyRow(LOG_COLS, 'The From date must not be after the To date.');
      UI.pagination($('r-pager'), null);
      return;
    }
    const p = new URLSearchParams({ page: state.page, limit: state.limit });
    const q = $('r-search').value.trim();
    if (q) p.set('search', q);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    try {
      const r = await wb.get('stock_in.php?' + p.toString(), { signal: ctrl.signal });
      state.rows = UI.rows(r);
      $('r-tbody').innerHTML = state.rows.length ? state.rows.map(row => `<tr>
          <td>${UI.date(row.date_received)}</td>
          <td><code>${UI.esc(row.item_code)}</code></td>
          <td>${UI.esc(row.name)}</td>
          <td>${UI.esc(row.category)}</td>
          <td class="num">${UI.qty(row.quantity)} ${UI.esc(row.unit)}</td>
          <td>${row.remarks ? UI.esc(row.remarks) : '<span style="color:var(--faint)">—</span>'}</td>
          <td style="white-space:nowrap;text-align:right">
            <button class="btn sm" type="button" data-edit="${row.stock_in_id}">Edit</button>
            <button class="btn sm danger" type="button" data-del="${row.stock_in_id}">Delete</button>
          </td>
        </tr>`).join('') : UI.emptyRow(LOG_COLS, q || from || to ? 'No receipts match these filters.' : 'No receipts recorded yet.');
      UI.pagination($('r-pager'), r.pagination, (page, limit) => { state.page = page; state.limit = limit; loadReceipts(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      $('r-tbody').innerHTML = UI.emptyRow(LOG_COLS, 'Could not load receipts.');
    }
  }

  const resetLog = () => { state.page = 1; loadReceipts(); };
  $('r-search').addEventListener('input', UI.debounce(resetLog, 300));
  $('r-from').addEventListener('change', resetLog);
  $('r-to').addEventListener('change', resetLog);

  function openEdit(row) {
    const m = UI.modal({
      title: `Edit receipt — ${row.item_code}`,
      bodyHTML: `
        <form id="e-form" autocomplete="off" novalidate>
          <p class="hint" style="margin:0 0 12px">${UI.esc(row.name)}. Changes that would make stock go negative on any later date are refused.</p>
          <div class="form-grid">
            <div class="field"><label class="fl" for="e-qty">Quantity ${REQ}</label>
              <input type="number" id="e-qty" min="1" step="1" value="${row.quantity}"></div>
            <div class="field"><label class="fl" for="e-date">Date received ${REQ}</label>
              <input type="date" id="e-date" value="${UI.esc(row.date_received)}"></div>
          </div>
          <div class="field"><label class="fl" for="e-rem">Remarks ${OPT}</label>
            <input type="text" id="e-rem" maxlength="255" value="${UI.esc(row.remarks || '')}"></div>
          <div class="field-err" id="e-err"></div>
        </form>`,
      footerHTML: `<button class="btn" type="button" data-close>Cancel</button>
                   <button class="btn primary" type="submit" form="e-form" id="e-save">Save changes</button>`
    });
    const q = (s) => m.el.querySelector(s);
    q('[data-close]').onclick = () => m.close();
    q('#e-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const qty = q('#e-qty').value.trim();
      const date = q('#e-date').value;
      if (!/^\d+$/.test(qty) || Number(qty) < 1) { q('#e-err').textContent = 'Quantity must be a whole number of 1 or more.'; return; }
      if (!date) { q('#e-err').textContent = 'Date received is required.'; return; }
      q('#e-save').disabled = true;
      try {
        await wb.put('stock_in.php?id=' + row.stock_in_id, { quantity: Number(qty), date_received: date, remarks: q('#e-rem').value.trim() });
        UI.toast('Receipt updated');
        m.close();
        await Promise.all([loadReceipts(), loadItems()]);
        renderCart();
      } catch (ex) {
        q('#e-err').textContent = ex.message;
        q('#e-save').disabled = false;
      }
    });
  }

  $('r-tbody').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const row = state.rows.find(r => r.stock_in_id === Number(b.dataset.edit || b.dataset.del));
    if (!row) return;
    if (b.dataset.edit) { openEdit(row); return; }
    const ok = await UI.confirm(`Delete this receipt of ${row.quantity} ${row.unit} ${row.name}? Stock on hand will be reduced and cannot go negative.`, { danger: true });
    if (!ok) return;
    try {
      await wb.del('stock_in.php?id=' + row.stock_in_id);
      UI.toast('Receipt deleted');
      await Promise.all([loadReceipts(), loadItems()]);
      renderCart();
    } catch (ex) {
      UI.toast(ex.message, 'err'); // trigger guard: stock would go negative -> 409
    }
  });

  await loadItems();
  renderCart();
  await loadReceipts();
})();
