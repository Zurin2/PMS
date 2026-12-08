/* PMS — Customers: server search + pages, add/edit form with subtype fields
   and contacts, and an account view (deliveries, billed, paid, outstanding) */
(async () => {
  UI.shell('customers', 'Customers');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const COLS = 7;

  content.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <div class="col" style="width:150px">
          <label class="fl" for="csType">Type ${OPT}</label>
          <select id="csType">
            <option value="">All</option>
            <option value="SCHOOL">SCHOOL</option>
            <option value="OFFICE">OFFICE</option>
          </select>
        </div>
        <div style="flex:1;min-width:220px">
          <label class="fl" for="csSearch">Search ${OPT}</label>
          <input type="search" id="csSearch" placeholder="Name, address, head, contact person, phone or email…">
        </div>
        <button class="btn primary" id="csAdd" type="button" style="margin-left:auto">＋ Add customer</button>
      </div>
      <div class="card-body flush"><div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th>Name</th><th>Type</th><th>Address</th><th>Contact info</th><th>Details</th>
            <th class="num">Outstanding</th><th style="text-align:right">Actions</th>
          </tr></thead>
          <tbody id="csRows">${UI.emptyRow(COLS, 'Loading…')}</tbody>
        </table>
      </div></div>
      <div id="csPager"></div>
    </div>`;

  const typeEl = document.getElementById('csType');
  const searchEl = document.getElementById('csSearch');
  const tbody = document.getElementById('csRows');
  let cache = [];
  const state = { page: 1, limit: 20 };
  let ctrl = null;

  const SCHOOL_LEVELS = ['ELEMENTARY', 'JUNIOR_HIGH', 'SENIOR_HIGH', 'COLLEGE', 'OTHER'];
  const OFFICE_TYPES = ['GOVERNMENT', 'PRIVATE'];
  const CTYPES = ['MOBILE', 'LANDLINE', 'EMAIL'];

  /* Search, type and page go to the server; stale requests are cancelled */
  async function load() {
    const p = new URLSearchParams({ page: state.page, limit: state.limit });
    if (typeEl.value) p.set('type', typeEl.value);
    const q = searchEl.value.trim();
    if (q) p.set('search', q);
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    try {
      const r = await wb.get('customers.php?' + p.toString(), { signal: ctrl.signal });
      cache = UI.rows(r);
      render(q || typeEl.value);
      UI.pagination('csPager', r.pagination, (page, limit) => { state.page = page; state.limit = limit; load(); });
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      tbody.innerHTML = UI.emptyRow(COLS, 'Could not load customers.');
    }
  }

  const detailOf = (c) => c.customer_type === 'SCHOOL'
    ? [c.school_level ?? '', c.head_name ? 'Head: ' + c.head_name : ''].filter(Boolean).join(' · ')
    : [c.office_type ?? '', c.contact_person ?? ''].filter(Boolean).join(' · ');

  function render(filtered) {
    if (!cache.length) { tbody.innerHTML = UI.emptyRow(COLS, filtered ? 'No customers match these filters.' : 'No customers found.'); return; }
    tbody.innerHTML = cache.map(c => {
      const contacts = (c.contacts || []).map(x => `${x.contact_type}: ${x.contact_value}`).join(' · ');
      const id = Number(c.customer_id);
      const out = Number(c.outstanding || 0);
      return `<tr>
        <td><strong>${UI.esc(c.name)}</strong></td>
        <td>${UI.badge(c.customer_type, UI.typeTone(c.customer_type))}</td>
        <td>${UI.esc(c.address)}</td>
        <td>${UI.esc(contacts || '—')}</td>
        <td>${UI.esc(detailOf(c) || '—')}</td>
        <td class="num${out > 0 ? ' tag-low' : ''}">${UI.money(out)}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn sm linklike" data-view="${id}" type="button">View</button>
          <button class="btn sm linklike" data-edit="${id}" type="button">Edit</button>
          <button class="btn sm danger" data-del="${id}" type="button">Delete</button>
        </td>
      </tr>`;
    }).join('');
  }

  /* ---- View customer (account totals from v_customer_account) ---- */
  async function openView(id) {
    let c;
    try { c = await wb.get('customers.php?id=' + id); } catch (ex) { UI.toast(ex.message, 'err'); return; }
    const mv = (l, v) => `<div><div class="lbl">${l}</div><div class="val">${UI.esc(v)}</div></div>`;
    const m = UI.modal({
      title: c.name,
      bodyHTML: `
        <div class="meta-grid">
          ${mv('Type', c.customer_type)}
          ${mv('Address', c.address)}
          ${c.customer_type === 'SCHOOL'
            ? mv('School level', c.school_level ?? '—') + mv('Head name', c.head_name || '—')
            : mv('Office type', c.office_type ?? '—') + mv('Contact person', c.contact_person || '—')}
        </div>
        <div class="kpi-grid" style="margin:16px 0 0">
          <div class="kpi"><div class="kpi-label">Deliveries</div><div class="kpi-value">${UI.qty(c.delivery_count)}</div><div class="kpi-note">Delivered orders</div></div>
          <div class="kpi"><div class="kpi-label">Total billed</div><div class="kpi-value">${UI.money(c.total_billed)}</div></div>
          <div class="kpi positive"><div class="kpi-label">Total paid</div><div class="kpi-value">${UI.money(c.total_paid)}</div></div>
          <div class="kpi${Number(c.outstanding) > 0 ? ' negative' : ''}"><div class="kpi-label">Outstanding</div><div class="kpi-value">${UI.money(c.outstanding)}</div></div>
        </div>
        <div class="section-title">Contacts</div>
        ${(c.contacts || []).length
          ? c.contacts.map(x => `<div>${UI.badge(x.contact_type, 'mute')} ${UI.esc(x.contact_value)}</div>`).join('')
          : '<p class="hint" style="margin:0">No contacts saved.</p>'}`,
      footerHTML: `<a class="btn" href="deliveries.html">Open Deliveries</a>
                   <button class="btn primary" type="button" data-close>Close</button>`
    });
    m.el.querySelector('[data-close]').onclick = () => m.close();
  }

  /* ---- Add / Edit modal ---- */
  function contactRow(type = 'MOBILE', value = '') {
    const wrap = document.createElement('div');
    wrap.className = 'inline-form';
    wrap.style.marginBottom = '8px';
    wrap.innerHTML = `
      <div class="col narrow">
        <select data-ctype aria-label="Contact type">${CTYPES.map(t => `<option value="${t}"${t === type ? ' selected' : ''}>${t}</option>`).join('')}</select>
      </div>
      <div style="flex:1"><input type="text" data-cvalue maxlength="120" placeholder="Contact value" value="${UI.esc(value)}" aria-label="Contact value"></div>
      <button class="btn sm" type="button" data-rm title="Remove contact">✕</button>`;
    wrap.querySelector('[data-rm]').addEventListener('click', () => wrap.remove());
    return wrap;
  }

  function openModal(c) {
    const isNew = !c;
    const t0 = c?.customer_type ?? 'SCHOOL';
    const m = UI.modal({
      title: isNew ? 'Add customer' : 'Edit customer',
      bodyHTML: `
        <form id="cuForm" autocomplete="off" novalidate>
          <div class="field"><label class="fl" for="cuName">Name ${REQ}</label>
            <input type="text" id="cuName" maxlength="150" value="${UI.esc(c?.name ?? '')}" required></div>
          <div class="field"><label class="fl" for="cuAddr">Address ${REQ}</label>
            <input type="text" id="cuAddr" maxlength="255" value="${UI.esc(c?.address ?? '')}" required></div>
          <div class="field"><label class="fl">Customer type ${REQ}</label>
            <label style="margin-right:18px"><input type="radio" name="cuType" value="SCHOOL"${t0 === 'SCHOOL' ? ' checked' : ''}> SCHOOL</label>
            <label><input type="radio" name="cuType" value="OFFICE"${t0 === 'OFFICE' ? ' checked' : ''}> OFFICE</label></div>
          <div id="cuSchoolFields" style="display:none">
            <div class="form-grid">
              <div class="field"><label class="fl" for="cuLevel">School level ${REQ}</label>
                <select id="cuLevel">${SCHOOL_LEVELS.map(l =>
                  `<option value="${l}"${l === (c?.school_level ?? 'ELEMENTARY') ? ' selected' : ''}>${l.replace('_', ' ')}</option>`).join('')}</select></div>
              <div class="field"><label class="fl" for="cuHead">Head name ${OPT}</label>
                <input type="text" id="cuHead" maxlength="100" value="${UI.esc(c?.head_name ?? '')}"></div>
            </div>
          </div>
          <div id="cuOfficeFields" style="display:none">
            <div class="form-grid">
              <div class="field"><label class="fl" for="cuOfficeType">Office type ${REQ}</label>
                <select id="cuOfficeType">${OFFICE_TYPES.map(l =>
                  `<option value="${l}"${l === (c?.office_type ?? 'GOVERNMENT') ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
              <div class="field"><label class="fl" for="cuPerson">Contact person ${OPT}</label>
                <input type="text" id="cuPerson" maxlength="100" value="${UI.esc(c?.contact_person ?? '')}"></div>
            </div>
          </div>
          <div class="section-title">Contacts ${OPT}</div>
          <div id="cuContacts"></div>
          <button class="btn ghost" type="button" id="cuAddContact">＋ Add contact</button>
          <div class="field-err" id="cuErr"></div>
          <button type="submit" hidden></button>
        </form>`,
      footerHTML: `
        <button class="btn" type="button" data-close>Cancel</button>
        <button class="btn primary" type="submit" form="cuForm" id="cuSave">${isNew ? 'Create customer' : 'Save changes'}</button>`
    });

    const q = (s) => m.el.querySelector(s);
    const contBox = q('#cuContacts');
    (c?.contacts || []).forEach(x => contBox.appendChild(contactRow(x.contact_type, x.contact_value)));

    const applyType = () => {
      const t = m.el.querySelector('input[name="cuType"]:checked')?.value;
      q('#cuSchoolFields').style.display = t === 'SCHOOL' ? '' : 'none';
      q('#cuOfficeFields').style.display = t === 'OFFICE' ? '' : 'none';
    };
    m.el.querySelectorAll('input[name="cuType"]').forEach(r => r.addEventListener('change', applyType));
    applyType();

    q('#cuAddContact').addEventListener('click', () => {
      const row = contactRow();
      contBox.appendChild(row);
      row.querySelector('[data-cvalue]').focus();
    });
    q('[data-close]').addEventListener('click', () => m.close());

    /* Enter in any field submits the form */
    q('#cuForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = q('#cuErr');
      err.textContent = '';
      const name = q('#cuName').value.trim();
      const address = q('#cuAddr').value.trim();
      const t = m.el.querySelector('input[name="cuType"]:checked')?.value || '';
      if (!name || !address || !t) { err.textContent = 'Name, address and customer type are required.'; return; }

      // Drop blanks and repeated contacts (same type + value) before sending
      const seen = new Set();
      const contacts = [...m.el.querySelectorAll('#cuContacts .inline-form')].map(row => ({
        contact_type: row.querySelector('[data-ctype]').value,
        contact_value: row.querySelector('[data-cvalue]').value.trim()
      })).filter(x => {
        const key = x.contact_type + '|' + x.contact_value.toLowerCase();
        if (!x.contact_value || seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      const body = { name, address, customer_type: t, contacts };
      if (t === 'SCHOOL') {
        body.school_level = q('#cuLevel').value;
        body.head_name = q('#cuHead').value.trim() || null;
        if (!body.school_level) { err.textContent = 'School level is required.'; return; }
      } else {
        body.office_type = q('#cuOfficeType').value;
        body.contact_person = q('#cuPerson').value.trim() || null;
        if (!body.office_type) { err.textContent = 'Office type is required.'; return; }
      }

      const btn = q('#cuSave');
      btn.disabled = true;
      try {
        if (isNew) await wb.post('customers.php', body);
        else await wb.put('customers.php?id=' + c.customer_id, body);
        m.close();
        UI.toast(isNew ? 'Customer created' : 'Customer updated');
        load();
      } catch (ex) {
        err.textContent = ex.message; /* e.g. 409 office with bidding orders cannot become a school */
        btn.disabled = false;
      }
    });
  }

  /* ---- Row actions ---- */
  tbody.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = Number(b.dataset.view || b.dataset.edit || b.dataset.del);
    const c = cache.find(x => Number(x.customer_id) === id);
    if (!c) return;
    if (b.dataset.view) openView(id);
    else if (b.dataset.edit) openModal(c);
    else if (b.dataset.del) {
      if (await UI.confirm(`Delete customer "${c.name}"? This cannot be undone.`, { danger: true })) {
        try {
          await wb.del('customers.php?id=' + id);
          UI.toast('Customer deleted');
          load();
        } catch (ex) { UI.toast(ex.message, 'err'); } /* 409 "Customer has deliveries" surfaced here */
      }
    }
  });

  const reset = () => { state.page = 1; load(); };
  document.getElementById('csAdd').addEventListener('click', () => openModal(null));
  typeEl.addEventListener('change', reset);
  searchEl.addEventListener('input', UI.debounce(reset, 300));

  await load();
})();
