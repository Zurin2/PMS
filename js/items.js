/* PMS — items: server-side search/filters + pages, item form with automatic
   per-category codes, item history view, restore, and category management */
(async () => {
  UI.shell('items', 'Items', 'Master list & stock levels');
  await UI.guard();

  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const state = { items: [], cats: [], page: 1, limit: 20 };
  const COLS = 9;
  let ctrl = null;

  content.innerHTML = `
    <div class="card">
      <div class="toolbar inline-form">
        <div class="col" style="width:230px">
          <input type="search" id="f-search" placeholder="Search code, name, category, unit…" aria-label="Search items">
        </div>
        <div class="col">
          <select id="f-cat" aria-label="Category"><option value="">All categories</option></select>
        </div>
        <div class="col narrow">
          <select id="f-status" aria-label="Status">
            <option value="">All status</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="ARCHIVED">ARCHIVED</option>
          </select>
        </div>
        <label class="hint" style="display:flex;align-items:center;gap:6px;font-size:13px;color:var(--ink-2);margin:0">
          <input type="checkbox" id="f-low" style="width:auto"> Low stock only
        </label>
        <span style="flex:1"></span>
        <button class="btn" id="btn-cats" type="button">Manage Categories</button>
        <button class="btn" id="btn-add-cat" type="button">+ Add Category</button>
        <button class="btn primary" id="btn-add" type="button">+ Add Item</button>
      </div>
      <div class="tablewrap">
        <table class="grid">
          <thead>
            <tr>
              <th>Item code</th><th>Name</th><th>Category</th><th>Unit</th>
              <th class="num">Price</th><th class="num">On hand</th><th class="num">Low-stock level</th>
              <th>Status</th><th>Actions</th>
            </tr>
          </thead>
          <tbody id="i-tbody">${UI.emptyRow(COLS, 'Loading…')}</tbody>
        </table>
      </div>
      <div id="i-pager"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);

  /* ---------- categories ---------- */
  async function loadCats() {
    try {
      state.cats = UI.rows(await wb.get('categories.php?mode=options'));
    } catch (ex) {
      UI.toast(ex.message, 'err');
    }
    const keep = $('f-cat').value;
    $('f-cat').innerHTML = '<option value="">All categories</option>' +
      state.cats.map(c => `<option value="${c.category_id}">${UI.esc(c.name)} (${UI.esc(c.code_prefix)})</option>`).join('');
    UI.setSelectValue($('f-cat'), keep);
  }

  /* ---------- items (server-side filters + pages) ---------- */
  async function refresh() {
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const p = new URLSearchParams({ page: state.page, limit: state.limit });
    const q = $('f-search').value.trim();
    if (q) p.set('search', q);
    if ($('f-cat').value) p.set('category', $('f-cat').value);
    if ($('f-status').value) p.set('status', $('f-status').value);
    if ($('f-low').checked) p.set('low_stock', '1');
    try {
      const r = await wb.get('items.php?' + p.toString(), { signal: ctrl.signal });
      state.items = UI.rows(r);
      // Deleting the last row of the last page: step back one page
      if (!state.items.length && state.page > 1 && r.pagination && state.page > r.pagination.total_pages) {
        state.page = r.pagination.total_pages;
        return refresh();
      }
      render();
      UI.pagination($('i-pager'), r.pagination, (page, limit) => { state.page = page; state.limit = limit; refresh(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      $('i-tbody').innerHTML = UI.emptyRow(COLS, 'Could not load items.');
    }
  }

  const isLow = (it) => Number(it.stock_on_hand) <= Number(it.low_stock_level);

  function render() {
    $('i-tbody').innerHTML = state.items.length ? state.items.map(it => `<tr>
        <td class="mono">${UI.esc(it.item_code)}</td>
        <td>${UI.esc(it.name)}</td>
        <td>${UI.esc(it.category)}</td>
        <td>${UI.esc(it.unit)}</td>
        <td class="num">${UI.money(it.unit_price)}</td>
        <td class="num">${isLow(it)
          ? `<span class="tag-low" title="At or below the low-stock level">${UI.qty(it.stock_on_hand)}</span>`
          : UI.qty(it.stock_on_hand)}</td>
        <td class="num">${UI.qty(it.low_stock_level)}</td>
        <td>${UI.badge(it.status, it.status === 'ACTIVE' ? 'pos' : 'mute')}</td>
        <td style="white-space:nowrap">
          <button class="btn sm linklike" type="button" data-view="${it.item_id}">View</button>
          <button class="btn sm" type="button" data-edit="${it.item_id}">Edit</button>
          ${it.status === 'ARCHIVED'
            ? `<button class="btn sm" type="button" data-restore="${it.item_id}">Restore</button>`
            : `<button class="btn sm danger" type="button" data-del="${it.item_id}">Delete</button>`}
        </td>
      </tr>`).join('') : UI.emptyRow(COLS, 'No items match the current filters.');
  }

  /* ---------- filters (each change goes back to page 1) ---------- */
  const reset = () => { state.page = 1; refresh(); };
  $('f-search').addEventListener('input', UI.debounce(reset, 300));
  $('f-cat').addEventListener('change', reset);
  $('f-status').addEventListener('change', reset);
  $('f-low').addEventListener('change', reset);

  /* ---------- item add / edit ---------- */
  const catOptions = () => state.cats.map(c =>
    `<option value="${c.category_id}">${UI.esc(c.name)} (${UI.esc(c.code_prefix)})</option>`).join('');

  function openForm(item) {
    const create = !item;
    const m = UI.modal({
      title: create ? 'New Item' : 'Edit Item',
      bodyHTML: `
        <form id="item-form" autocomplete="off" novalidate>
          <div class="form-grid">
            <div class="field">
              <label class="fl" for="fm-category">Category ${REQ}</label>
              <div style="display:flex;gap:6px">
                <select id="fm-category" required><option value="">— select category —</option>${catOptions()}</select>
                <button class="btn sm" type="button" id="fm-newcat" title="Create a new category">＋ New</button>
              </div>
            </div>
            <div class="field">
              <label class="fl" for="fm-code">Item code <span class="opt-tag">(Auto-generated)</span></label>
              <input type="text" id="fm-code" readonly value="${create ? '' : UI.esc(item.item_code)}"
                     placeholder="${create ? 'Pick a category first' : ''}" ${create ? '' : 'disabled aria-disabled="true"'}>
              ${create
                ? `<label class="hint" style="display:flex;align-items:center;gap:6px;margin-top:5px">
                     <input type="checkbox" id="fm-custom" style="width:auto"> Type a custom code instead</label>`
                : '<div class="hint">Item code cannot be changed.</div>'}
            </div>
            <div class="field span2">
              <label class="fl" for="fm-name">Name ${REQ}</label>
              <input type="text" id="fm-name" maxlength="120" required value="${create ? '' : UI.esc(item.name)}">
            </div>
            <div class="field">
              <label class="fl" for="fm-unit">Unit ${REQ}</label>
              <input type="text" id="fm-unit" maxlength="20" required placeholder="pc, box, ream…" value="${create ? '' : UI.esc(item.unit)}">
            </div>
            <div class="field">
              <label class="fl" for="fm-price">Unit price ${REQ}</label>
              <input type="number" id="fm-price" step="0.01" min="0" required value="${create ? '' : Number(item.unit_price).toFixed(2)}">
            </div>
            <div class="field">
              <label class="fl" for="fm-lsl">Low-stock level ${OPT}</label>
              <input type="number" id="fm-lsl" step="1" min="0" value="${create ? 0 : Number(item.low_stock_level)}">
              <div class="hint">Shown in red when stock on hand is at or below this.</div>
            </div>
            ${create ? '' : `
            <div class="field">
              <label class="fl" for="fm-status">Status</label>
              <select id="fm-status">
                <option value="ACTIVE"${item.status === 'ACTIVE' ? ' selected' : ''}>ACTIVE</option>
                <option value="ARCHIVED"${item.status === 'ARCHIVED' ? ' selected' : ''}>ARCHIVED</option>
              </select>
              <div class="hint">Set back to ACTIVE to restore an archived item.</div>
            </div>`}
          </div>
          <div class="field-err" id="fm-err"></div>
        </form>`,
      footerHTML: `
        <button class="btn" type="button" data-act="cancel">Cancel</button>
        <button class="btn primary" type="submit" form="item-form" id="fm-save">Save</button>`
    });
    const q = (s) => m.el.querySelector(s);
    const catSel = q('#fm-category');
    const codeEl = q('#fm-code');
    const custom = q('#fm-custom');

    if (!create) UI.setSelectValue(catSel, item.category_id, item.category);

    /* Auto code preview from the server, whenever the category changes */
    let codeReq = 0;
    async function previewCode() {
      if (!create || (custom && custom.checked)) return;
      const cid = catSel.value;
      if (!cid) { codeEl.value = ''; return; }
      const mine = ++codeReq;
      codeEl.value = '…';
      try {
        const r = await wb.get('items.php?action=next_code&category_id=' + encodeURIComponent(cid));
        if (mine === codeReq) codeEl.value = r.next_code || '';
      } catch (ex) {
        if (mine === codeReq) codeEl.value = '';
        UI.toast(ex.message, 'err');
      }
    }
    catSel.addEventListener('change', previewCode);
    if (custom) {
      custom.addEventListener('change', () => {
        codeEl.readOnly = !custom.checked;
        if (custom.checked) { codeEl.value = ''; codeEl.placeholder = 'e.g. SS-9001'; codeEl.focus(); }
        else { codeEl.placeholder = 'Pick a category first'; previewCode(); }
      });
    }
    q('#fm-newcat').addEventListener('click', () => openCategoryForm(null, async (cat) => {
      await loadCats();
      catSel.innerHTML = '<option value="">— select category —</option>' + catOptions();
      UI.setSelectValue(catSel, cat.category_id);
      previewCode();
    }));

    q('[data-act="cancel"]').onclick = () => m.close();

    q('#item-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = q('#fm-err');
      err.textContent = '';
      const body = {
        category_id: Number(catSel.value),
        name: q('#fm-name').value.trim(),
        unit: q('#fm-unit').value.trim(),
        unit_price: q('#fm-price').value,
        low_stock_level: q('#fm-lsl').value === '' ? 0 : Number(q('#fm-lsl').value)
      };
      if (!body.category_id) { err.textContent = 'Choose a category.'; return; }
      if (!body.name || !body.unit) { err.textContent = 'Name and unit are required.'; return; }
      if (body.unit_price === '' || !(Number(body.unit_price) >= 0) || !/^\d+(\.\d{1,2})?$/.test(body.unit_price)) {
        err.textContent = 'Unit price must be 0 or more, with at most 2 decimals.'; return;
      }
      body.unit_price = Number(body.unit_price);
      if (!Number.isInteger(body.low_stock_level) || body.low_stock_level < 0) {
        err.textContent = 'Low-stock level must be a whole number, 0 or more.'; return;
      }
      if (create && custom && custom.checked) {
        const code = codeEl.value.trim();
        if (!code) { err.textContent = 'Type a custom code or untick the custom code box.'; return; }
        body.item_code = code;
      }
      if (!create) body.status = q('#fm-status').value;

      const btn = q('#fm-save');
      btn.disabled = true;
      try {
        if (create) {
          const r = await wb.post('items.php', body);
          UI.toast(`Item ${r.item_code} created`);
        } else {
          await wb.put('items.php?id=' + item.item_id, body);
          UI.toast('Item updated');
        }
        m.close();
        await Promise.all([refresh(), loadCats()]);
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false;
      }
    });
  }

  /* ---------- item history view ---------- */
  async function openView(id) {
    let it;
    try { it = await wb.get('items.php?id=' + id); } catch (ex) { UI.toast(ex.message, 'err'); return; }
    const mv = (l, v) => `<div><div class="lbl">${l}</div><div class="val">${v}</div></div>`;
    const prices = it.price_history || [];
    const statuses = it.status_history || [];
    const m = UI.modal({
      title: `${it.item_code} — ${it.name}`,
      width: 'wide',
      bodyHTML: `
        <div class="meta-grid">
          ${mv('Category', UI.esc(it.category))}
          ${mv('Unit', UI.esc(it.unit))}
          ${mv('Unit price', UI.money(it.unit_price))}
          ${mv('Stock on hand', isLow(it) ? `<span class="tag-low">${UI.qty(it.stock_on_hand)}</span>` : UI.qty(it.stock_on_hand))}
          ${mv('Low-stock level', UI.qty(it.low_stock_level))}
          ${mv('Status', UI.badge(it.status, it.status === 'ACTIVE' ? 'pos' : 'mute'))}
        </div>
        <div class="section-title">Price history</div>
        <div class="tablewrap"><table class="grid">
          <thead><tr><th>Effective</th><th class="num">Price</th></tr></thead>
          <tbody>${prices.length ? prices.map(p => `<tr><td>${UI.esc(p.effective_at)}</td><td class="num">${UI.money(p.price)}</td></tr>`).join('')
            : UI.emptyRow(2, 'No price history.')}</tbody>
        </table></div>
        <div class="section-title">Status history</div>
        <div class="tablewrap"><table class="grid">
          <thead><tr><th>Changed</th><th>From</th><th>To</th></tr></thead>
          <tbody>${statuses.length ? statuses.map(s => `<tr><td>${UI.esc(s.changed_at)}</td>
              <td>${UI.badge(s.old_status, s.old_status === 'ACTIVE' ? 'pos' : 'mute')}</td>
              <td>${UI.badge(s.new_status, s.new_status === 'ACTIVE' ? 'pos' : 'mute')}</td></tr>`).join('')
            : UI.emptyRow(3, 'Never archived or restored.')}</tbody>
        </table></div>`,
      footerHTML: `<a class="btn" href="stock_card.html?item_id=${Number(it.item_id)}">Open Stock Card</a>
                   <button class="btn primary" type="button" data-close>Close</button>`
    });
    m.el.querySelector('[data-close]').onclick = () => m.close();
  }

  /* ---------- category add / edit ---------- */
  function derivePrefix(name) {
    const words = String(name || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
    let p = words.length >= 2 ? words.map(w => w[0]).join('').slice(0, 8)
          : words.length === 1 ? words[0].slice(0, 2) : '';
    if (p && p.length < 2) p = p.padEnd(2, 'X');
    return p;
  }

  function openCategoryForm(cat, onSaved) {
    const create = !cat;
    const m = UI.modal({
      title: create ? 'Add Category' : 'Edit Category',
      bodyHTML: `
        <form id="cat-form" autocomplete="off" novalidate>
          <div class="field">
            <label class="fl" for="cf-name">Category name ${REQ}</label>
            <input type="text" id="cf-name" maxlength="50" required value="${create ? '' : UI.esc(cat.name)}">
          </div>
          <div class="field">
            <label class="fl" for="cf-prefix">Code prefix ${OPT}</label>
            <input type="text" id="cf-prefix" maxlength="10" placeholder="Leave blank to create it from the name"
                   value="${create ? '' : UI.esc(cat.code_prefix)}">
            <div class="hint" id="cf-preview"></div>
          </div>
          <div class="field">
            <label class="fl" for="cf-desc">Description ${OPT}</label>
            <textarea id="cf-desc" rows="2" maxlength="255">${create ? '' : UI.esc(cat.description || '')}</textarea>
          </div>
          <div class="field-err" id="cf-err"></div>
        </form>`,
      footerHTML: `
        <button class="btn" type="button" data-act="cancel">Cancel</button>
        <button class="btn primary" type="submit" form="cat-form" id="cf-save">${create ? 'Create category' : 'Save changes'}</button>`
    });
    const q = (s) => m.el.querySelector(s);
    const preview = () => {
      const typed = q('#cf-prefix').value.trim().toUpperCase();
      const p = typed || derivePrefix(q('#cf-name').value);
      q('#cf-preview').textContent = p
        ? `${typed ? 'Prefix' : 'Auto'}: ${p} → ${p}-0001${create ? '' : ' (new items continue from the last number)'}`
        : '2–10 letters or digits, e.g. CH → CH-0001';
    };
    q('#cf-name').addEventListener('input', preview);
    q('#cf-prefix').addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      e.target.value = e.target.value.toUpperCase();
      e.target.setSelectionRange(pos, pos);
      preview();
    });
    preview();
    q('[data-act="cancel"]').onclick = () => m.close();

    q('#cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = q('#cf-err');
      err.textContent = '';
      const name = q('#cf-name').value.trim();
      const code_prefix = q('#cf-prefix').value.trim().toUpperCase();
      const description = q('#cf-desc').value.trim();
      if (!name) { err.textContent = 'Category name is required.'; return; }
      if (code_prefix && !/^[A-Z0-9]{2,10}$/.test(code_prefix)) {
        err.textContent = 'Code prefix must be 2–10 letters or digits.'; return;
      }
      const btn = q('#cf-save');
      btn.disabled = true;
      try {
        const body = { name, code_prefix, description };
        const r = create
          ? await wb.post('categories.php', body)
          : await wb.put('categories.php?id=' + cat.category_id, body);
        UI.toast(create ? `Category created (prefix ${r.code_prefix})` : 'Category updated');
        m.close();
        if (onSaved) await onSaved(r);
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false;
      }
    });
  }

  /* ---------- manage categories ---------- */
  function openCategories() {
    const m = UI.modal({
      title: 'Manage Categories',
      width: 'wide',
      bodyHTML: `
        <div class="tablewrap"><table class="grid">
          <thead><tr><th>Name</th><th>Prefix</th><th>Description</th><th class="num">Items</th><th></th></tr></thead>
          <tbody id="mc-rows"></tbody>
        </table></div>`,
      footerHTML: `<button class="btn" type="button" data-close>Close</button>
                   <button class="btn primary" type="button" data-new>+ Add Category</button>`
    });
    const body = m.el.querySelector('#mc-rows');
    const draw = () => {
      body.innerHTML = state.cats.length ? state.cats.map(c => `<tr>
          <td><strong>${UI.esc(c.name)}</strong></td>
          <td class="mono">${UI.esc(c.code_prefix)}</td>
          <td>${c.description ? UI.esc(c.description) : '<span style="color:var(--faint)">—</span>'}</td>
          <td class="num">${UI.qty(c.item_count)}</td>
          <td style="white-space:nowrap;text-align:right">
            <button class="btn sm" type="button" data-cedit="${c.category_id}">Edit</button>
            <button class="btn sm danger" type="button" data-cdel="${c.category_id}" ${c.item_count > 0 ? 'title="Has items; cannot be deleted"' : ''}>Delete</button>
          </td></tr>`).join('') : UI.emptyRow(5, 'No categories yet.');
    };
    const after = async () => { await loadCats(); draw(); refresh(); };
    draw();
    m.el.querySelector('[data-close]').onclick = () => m.close();
    m.el.querySelector('[data-new]').onclick = () => openCategoryForm(null, after);
    body.addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-cedit]');
      const dl = e.target.closest('[data-cdel]');
      if (ed) {
        openCategoryForm(state.cats.find(c => c.category_id === Number(ed.dataset.cedit)), after);
      } else if (dl) {
        const c = state.cats.find(x => x.category_id === Number(dl.dataset.cdel));
        if (!c || !await UI.confirm(`Delete category "${c.name}"? Categories that still have items cannot be deleted.`, { danger: true })) return;
        try {
          await wb.del('categories.php?id=' + c.category_id);
          UI.toast('Category deleted');
          await after();
        } catch (ex) { UI.toast(ex.message, 'err'); }
      }
    });
  }

  $('btn-add').addEventListener('click', () => openForm(null));
  $('btn-add-cat').addEventListener('click', () => openCategoryForm(null, async () => { await loadCats(); }));
  $('btn-cats').addEventListener('click', openCategories);

  /* ---------- row actions ---------- */
  $('i-tbody').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const find = (id) => state.items.find(x => x.item_id === Number(id));
    if (b.dataset.view) openView(Number(b.dataset.view));
    else if (b.dataset.edit) { const it = find(b.dataset.edit); if (it) openForm(it); }
    else if (b.dataset.del) remove(find(b.dataset.del));
    else if (b.dataset.restore) {
      const it = find(b.dataset.restore);
      if (!it || !await UI.confirm(`Restore "${it.name}" to ACTIVE?`, { okLabel: 'Restore' })) return;
      try {
        await wb.put('items.php?id=' + it.item_id, { status: 'ACTIVE' });
        UI.toast('Item restored');
        await refresh();
      } catch (ex) { UI.toast(ex.message, 'err'); }
    }
  });

  async function remove(it) {
    if (!it) return;
    const ok = await UI.confirm(`Delete "${it.name}"? Items with movement history are archived instead.`, { danger: true });
    if (!ok) return;
    try {
      const r = await wb.del('items.php?id=' + it.item_id);
      UI.toast(r && r.archived ? 'Item archived (has history)' : 'Item deleted');
      await Promise.all([refresh(), loadCats()]);
    } catch (ex) {
      UI.toast(ex.message, 'err');
    }
  }

  await loadCats();
  await refresh();
})();
