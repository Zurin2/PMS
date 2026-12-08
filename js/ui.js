/* PMS — shared UI kit: shell, guards, tables helpers, toasts, modals */
const UI = (() => {

  const NAV = [
    { key: 'dashboard',  ico: '▤', label: 'Dashboard',    href: 'dashboard.html',  group: null },
    { key: 'items',      ico: '▣', label: 'Items',         href: 'items.html',      group: 'Inventory' },
    { key: 'stock_in',   ico: '⇩', label: 'Stock In',      href: 'stock_in.html',   group: 'Inventory' },
    { key: 'stock_card', ico: '▥', label: 'Stock Card',    href: 'stock_card.html', group: 'Inventory' },
    { key: 'count',      ico: '⇆', label: 'Physical Count',href: 'count.html',      group: 'Inventory' },
    { key: 'customers',  ico: '◉', label: 'Customers',     href: 'customers.html',  group: 'Sales' },
    { key: 'deliveries', ico: '⇨', label: 'Deliveries',    href: 'deliveries.html', group: 'Sales' },
    { key: 'payments',   ico: '₱', label: 'Payments',      href: 'payments.html',   group: 'Sales' },
    { key: 'reports',    ico: '▦', label: 'Reports',       href: 'reports.html',    group: 'Insights' },
  ];

  const esc = (s) => String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

  const money = (n) => '₱' + Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  const qty = (n) => Number(n || 0).toLocaleString('en-PH');

  const date = (s) => {
    if (!s) return '—';
    const d = new Date(String(s).replace(' ', 'T'));
    if (isNaN(d)) return esc(s);
    return d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: '2-digit' });
  };

  const badge = (text, tone = 'mute') =>
    `<span class="badge ${esc(tone)}">${esc(text)}</span>`;

  /* status/type tone helpers shared by all pages */
  const statusTone = (s) => ({ DELIVERED: 'pos', CANCELLED: 'mute' }[s] || 'mute');
  const typeTone = (t) => ({ SCHOOL: 'info', OFFICE: 'warn', DIRECT: 'pos', BIDDING: 'warn' }[t] || 'mute');

  function toast(msg, type = 'ok') {
    let zone = document.getElementById('toast-zone');
    if (!zone) { zone = document.createElement('div'); zone.id = 'toast-zone'; document.body.appendChild(zone); }
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'err' ? ' err' : type === 'warn' ? ' warn' : '');
    el.textContent = msg;
    zone.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 260); },
      type === 'err' ? 5200 : 3200);
  }

  /* Resolves true only on the confirm button; Cancel, ✕, backdrop and Escape all resolve false. */
  function confirm(msg, { danger = false, okLabel = '' } = {}) {
    return new Promise((resolve) => {
      let answer = false;
      const m = modal({
        title: 'Please confirm',
        width: 'narrow',
        bodyHTML: `<p style="margin:0;color:var(--ink-2)">${esc(msg)}</p>`,
        footerHTML: `<button class="btn" type="button" data-act="no">Cancel</button>
                     <button class="btn ${danger ? 'danger' : 'primary'}" type="button" data-act="yes">${esc(okLabel || (danger ? 'Delete' : 'Confirm'))}</button>`,
        onClose: () => resolve(answer)
      });
      m.el.querySelector('[data-act="no"]').onclick = () => m.close();
      m.el.querySelector('[data-act="yes"]').onclick = () => { answer = true; m.close(); };
      m.el.querySelector('[data-act="yes"]').focus();
    });
  }

  /* modal({title, bodyHTML, footerHTML, width, onClose}) -> {el, close}
     Every way of closing (button, ✕, backdrop, Escape) runs the same close():
     it removes the Escape listener and calls onClose exactly once. */
  const MODALS = [];
  function modal({ title, bodyHTML = '', footerHTML = '', width = '', onClose = null }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal ${width === 'narrow' ? '' : width}" role="dialog" aria-modal="true">
        <div class="modal-head"><h3>${esc(title)}</h3><button class="x" type="button" aria-label="Close">✕</button></div>
        <div class="modal-body">${bodyHTML}</div>
        <div class="modal-foot">${footerHTML}</div>
      </div>`;
    document.body.appendChild(backdrop);
    let closed = false;
    MODALS.push(backdrop);
    // Only the top-most modal reacts to Escape (a confirm over a form closes alone)
    const onkey = (e) => { if (e.key === 'Escape' && MODALS[MODALS.length - 1] === backdrop) close(); };
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onkey);
      MODALS.splice(MODALS.indexOf(backdrop), 1);
      backdrop.remove();
      if (typeof onClose === 'function') onClose();
    }
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('.modal-head .x').addEventListener('click', close);
    document.addEventListener('keydown', onkey);
    // Focus the first editable field so typing can start right away
    const first = backdrop.querySelector(
      '.modal-body input:not([type=hidden]):not([disabled]):not([readonly]), .modal-body select:not([disabled]), .modal-body textarea:not([disabled])'
    );
    if (first) setTimeout(() => first.focus(), 0);
    return { el: backdrop, close };
  }

  /* debounce(fn, ms): run fn only after ms of quiet (search boxes) */
  function debounce(fn, ms = 250) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  /* pagination(el, pagination, onChange(page, limit)) — "Showing X–Y of Z", Prev/Next, page size */
  function pagination(el, p, onChange) {
    const box = typeof el === 'string' ? document.getElementById(el) : el;
    if (!box) return;
    if (!p) { box.innerHTML = ''; return; }
    const total = Number(p.total) || 0;
    const page = Number(p.page) || 1;
    const limit = Number(p.limit) || 20;
    const pages = Number(p.total_pages) || 1;
    const start = total ? (page - 1) * limit + 1 : 0;
    const end = Math.min(total, page * limit);
    const sizes = [10, 20, 50];
    if (!sizes.includes(limit)) sizes.push(limit);
    box.className = 'pagination';
    box.innerHTML = `
      <span class="pg-info">Showing ${qty(start)}–${qty(end)} of ${qty(total)}</span>
      <label style="display:inline-flex;align-items:center;gap:6px">Rows
        <select data-pg="size" aria-label="Rows per page">${sizes.sort((a, b) => a - b)
          .map(s => `<option value="${s}"${s === limit ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <button class="btn sm" type="button" data-pg="prev" ${p.has_prev ? '' : 'disabled'}>‹ Prev</button>
      <span class="pg-page">Page ${qty(page)} of ${qty(pages)}</span>
      <button class="btn sm" type="button" data-pg="next" ${p.has_next ? '' : 'disabled'}>Next ›</button>`;
    box.querySelector('[data-pg="prev"]').onclick = () => onChange(page - 1, limit);
    box.querySelector('[data-pg="next"]').onclick = () => onChange(page + 1, limit);
    box.querySelector('[data-pg="size"]').onchange = (e) => onChange(1, Number(e.target.value));
  }

  /* Rows from either a paginated envelope {data: [...]} or a plain array */
  const rows = (r) => Array.isArray(r) ? r : (r && Array.isArray(r.data) ? r.data : []);

  /* Today's local date as YYYY-MM-DD */
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  /* Label markers: required star and "(Optional)" tag */
  const REQ = '<span class="req">*</span>';
  const OPT = '<span class="opt-tag">(Optional)</span>';

  /* True for a fetch that was cancelled on purpose (newer search replaced it) */
  const isAbort = (ex) => ex && (ex.name === 'AbortError');

  /* Render the consistent sidebar + topbar into #shell[data-page] */
  function shell(activeKey, title, hint = '') {
    const shellEl = document.getElementById('shell');
    if (!shellEl) return;
    const page = shellEl.dataset.page || activeKey || '';

    let lastGroup = null;
    const links = NAV.map(n => {
      const isPage = n.key === page;
      let g = '';
      if (n.group && n.group !== lastGroup) { lastGroup = n.group; g = `<div class="nav-group">${n.group}</div>`; }
      return `${g}<a href="${n.href}" class="${isPage ? 'active' : ''}" ${isPage ? 'aria-current="page"' : ''}>
        <span class="nav-ico">${n.ico}</span>${n.label}</a>`;
    }).join('');

    shellEl.outerHTML = `
      <div class="app">
        <aside class="sidebar">
          <div class="brand">
            <div class="brand-name">PMS Trading</div>
            <div class="brand-sub">Inventory &amp; Delivery</div>
          </div>
          <nav class="nav" aria-label="Main">${links}</nav>
          <div class="user-strip">
            <span class="who" id="who">…</span>
            <button class="link-ghost" id="logout" type="button">Logout</button>
          </div>
        </aside>
        <div class="sb-backdrop" id="sb-backdrop" aria-hidden="true"></div>
        <main class="main">
          <header class="topbar">
            <button class="burger" id="burger" type="button" aria-label="Open menu" aria-expanded="false">
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            </button>
            <h1 class="page-title">${esc(title ?? page)}</h1>
            <span class="spacer"></span>
            ${hint ? `<span class="page-hint">${esc(hint)}</span>` : ''}
          </header>
          <section class="content" id="content"></section>
        </main>
      </div>`;

    document.getElementById('logout')?.addEventListener('click', async () => {
      try { await wb.post('auth.php?action=logout'); } catch {}
      location.href = 'login.html';
    });

    /* Drawer (mobile/tablet): burger opens the sidebar, backdrop/Escape/link-tap closes it */
    const burger = document.getElementById('burger');
    const backdrop = document.getElementById('sb-backdrop');
    const setDrawer = (open) => {
      document.body.classList.toggle('sb-open', open);
      burger?.setAttribute('aria-expanded', String(open));
    };
    burger?.addEventListener('click', () => setDrawer(!document.body.classList.contains('sb-open')));
    backdrop?.addEventListener('click', () => setDrawer(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });
    document.querySelectorAll('.sidebar .nav a').forEach((a) => a.addEventListener('click', () => setDrawer(false)));
    const mqDrawer = window.matchMedia('(max-width: 900px)');
    if (mqDrawer.addEventListener) {
      mqDrawer.addEventListener('change', (e) => { if (!e.matches) setDrawer(false); });
    } else if (mqDrawer.addListener) {
      mqDrawer.addListener((e) => { if (!e.matches) setDrawer(false); });
    }
  }

  /* Session guard + owner name rendering */
  async function guard() {
    try {
      const me = await wb.get('auth.php?action=me');
      const who = document.getElementById('who');
      if (who) who.textContent = me.full_name || me.username;
      return me;
    } catch (e) {
      if (e.message !== 'Session expired') console.warn(e);
      location.href = 'login.html';
      throw e;
    }
  }

  /* empty-state row helper */
  const emptyRow = (cols, msg = 'Nothing here yet.') =>
    `<tr class="empty-row"><td colspan="${cols}">${esc(msg)}</td></tr>`;

  /* Preselect a <select> generically: type-safe match on option value
     (id may arrive as number while option values are strings), with an
     optional fallback match on the option's text (e.g. category name). */
  function setSelectValue(el, val, fallbackText) {
    if (!el) return;
    const want = String(val ?? '');
    if (want !== '' && [...el.options].some(o => String(o.value) === want)) {
      el.value = want;
      return;
    }
    if (fallbackText) {
      const hit = [...el.options].find(o => o.text === fallbackText);
      if (hit) { el.value = hit.value; return; }
    }
    el.selectedIndex = el.selectedIndex >= 0 ? el.selectedIndex : 0;
  }

  /* addSearch(input, tbody): generic row filter on visible cell text.
     Case-insensitive + trimmed; empty query shows all rows; empty-state
     rows stay hidden while a query is active. A MutationObserver re-applies
     the query after render()/load() replaces rows, so the wiring survives
     table re-renders with no per-render calls. */
  function addSearch(input, tbody) {
    const box = typeof input === 'string' ? document.getElementById(input) : input;
    const body = typeof tbody === 'string' ? document.getElementById(tbody) : tbody;
    if (!box || !body) return;
    const apply = () => {
      const q = box.value.trim().toLowerCase();
      for (const tr of body.rows)
        tr.hidden = !!q && (tr.classList.contains('empty-row') ||
          !tr.textContent.toLowerCase().includes(q));
    };
    box.addEventListener('input', apply);
    new MutationObserver(apply).observe(body, { childList: true });
  }

  return {
    esc, money, qty, date, badge, statusTone, typeTone,
    toast, confirm, modal, shell, guard, emptyRow, setSelectValue, addSearch,
    debounce, pagination, rows, today, REQ, OPT, isAbort
  };
})();
