/* PMS — Reports: movement matrix (search, category, pages, full totals,
   print-all) / summary KPIs / monthly revenue */
(async () => {
  UI.shell('reports', 'Reports');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;
  const year = new Date().getFullYear();

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="toolbar no-print">
        <div class="col" style="width:200px">
          <label class="fl" for="rpType">Report ${REQ}</label>
          <select id="rpType">
            <option value="matrix">Movement matrix</option>
            <option value="summary">Summary</option>
            <option value="revenue">Revenue</option>
          </select>
        </div>
        <div class="col"><label class="fl" for="rpFrom">From ${REQ}</label><input type="date" id="rpFrom" value="${year}-01-01"></div>
        <div class="col"><label class="fl" for="rpTo">To ${REQ}</label><input type="date" id="rpTo" value="${UI.today()}"></div>
        <div class="col" id="rpCatBox" style="width:180px">
          <label class="fl" for="rpCat">Category ${OPT}</label>
          <select id="rpCat"><option value="">All</option></select>
        </div>
        <div id="rpSearchBox" style="flex:1;min-width:180px">
          <label class="fl" for="rpSearch">Search ${OPT}</label>
          <input type="search" id="rpSearch" placeholder="Code, name or unit…">
        </div>
        <button class="btn primary" id="rpRun" type="button">Run</button>
        <button class="btn" id="rpPrint" type="button">Print</button>
      </div>
      <div class="field-err no-print" id="rpErr" style="padding:0 16px 12px"></div>
    </div>
    <div id="rpOut"></div>`;

  const $ = (id) => document.getElementById(id);
  const typeEl = $('rpType'), fromEl = $('rpFrom'), toEl = $('rpTo');
  const catEl = $('rpCat'), searchEl = $('rpSearch'), errEl = $('rpErr');
  const out = $('rpOut');
  const mx = { page: 1, limit: 25 };
  let ctrl = null;

  try {
    const cats = UI.rows(await wb.get('categories.php?mode=options'));
    catEl.innerHTML = '<option value="">All</option>' +
      cats.map(c => `<option value="${Number(c.category_id)}">${UI.esc(c.name)}</option>`).join('');
  } catch (ex) { /* the filter is optional; the report still runs */ }

  const range = () => `${UI.date(fromEl.value)} – ${UI.date(toEl.value)}`;
  const num = (n) => UI.qty(n);
  const msgCard = (html, color) =>
    `<div class="card"><div class="card-body"><p style="color:var(--${color});margin:0">${html}</p></div></div>`;
  const kpiCard = (label, value, tone, note) =>
    `<div class="kpi${tone ? ' ' + tone : ''}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div>${note ? `<div class="kpi-note">${note}</div>` : ''}</div>`;

  function syncFilters() {
    const isMatrix = typeEl.value === 'matrix';
    $('rpCatBox').style.display = isMatrix ? '' : 'none';
    $('rpSearchBox').style.display = isMatrix ? '' : 'none';
  }

  /* Dates are checked here first, so a bad range never reaches the server */
  function validRange() {
    errEl.textContent = '';
    if (!fromEl.value || !toEl.value) { errEl.textContent = 'From and To dates are required.'; return false; }
    if (fromEl.value > toEl.value) { errEl.textContent = '"From" date must not be after "To" date.'; return false; }
    return true;
  }

  function matrixParams(all) {
    const p = new URLSearchParams({ report: 'matrix', from: fromEl.value, to: toEl.value });
    if (catEl.value) p.set('category', catEl.value);
    const q = searchEl.value.trim();
    if (q) p.set('search', q);
    if (all) p.set('limit', 'all');
    else { p.set('page', mx.page); p.set('limit', mx.limit); }
    return p;
  }

  async function run() {
    syncFilters();
    if (!validRange()) return;
    const type = typeEl.value;
    out.innerHTML = msgCard('Generating report…', 'muted');
    const url = type === 'matrix'
      ? 'reports.php?' + matrixParams(false).toString()
      : `reports.php?report=${type}&from=${fromEl.value}&to=${toEl.value}`;
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    try {
      const r = await wb.get(url, { signal: ctrl.signal });
      if (type === 'matrix') renderMatrix(r, true);
      else if (type === 'summary') renderSummary(r || {});
      else renderRevenue(UI.rows(r));
    } catch (ex) {
      if (UI.isAbort(ex)) return;
      UI.toast(ex.message, 'err');
      out.innerHTML = msgCard(UI.esc(ex.message), 'danger');
    }
  }

  /* TOTAL row comes from the server and covers every matching item, not just this page */
  function renderMatrix(r, paged) {
    const rows = UI.rows(r);
    const t = r.totals || {};
    const filtered = catEl.value || searchEl.value.trim();
    out.innerHTML = `
      <div class="card">
        <div class="card-head"><h2>Stock movement matrix</h2><span class="grow"></span><span class="hint">${range()}</span></div>
        <div class="card-body flush"><div class="tablewrap">
          <table class="grid">
            <thead><tr>
              <th>Code</th><th>Name</th><th>Category</th><th>Unit</th>
              <th class="num">Beginning</th><th class="num">In</th><th class="num">Out</th>
              <th class="num">Adj</th><th class="num">Ending</th>
            </tr></thead>
            <tbody>
              ${rows.length ? rows.map(x => `<tr>
                <td class="mono">${UI.esc(x.item_code)}</td>
                <td>${UI.esc(x.name)}</td>
                <td>${UI.esc(x.category)}</td>
                <td>${UI.esc(x.unit)}</td>
                <td class="num">${num(x.beginning)}</td>
                <td class="num">${num(x.in_qty)}</td>
                <td class="num">${num(x.out_qty)}</td>
                <td class="num">${num(x.adj)}</td>
                <td class="num">${num(x.ending)}</td>
              </tr>`).join('') : UI.emptyRow(9, filtered ? 'No items match these filters.' : 'No movement data for this period.')}
              ${rows.length ? `<tr>
                <td colspan="4"><strong>TOTAL</strong>${r.pagination && r.pagination.total_pages > 1 && paged ? ' <span class="hint">(all pages)</span>' : ''}</td>
                <td class="num"><strong>${num(t.beginning)}</strong></td>
                <td class="num"><strong>${num(t.in_qty)}</strong></td>
                <td class="num"><strong>${num(t.out_qty)}</strong></td>
                <td class="num"><strong>${num(t.adj)}</strong></td>
                <td class="num"><strong>${num(t.ending)}</strong></td>
              </tr>` : ''}
            </tbody>
          </table>
        </div></div>
        <div id="rpPager" class="no-print"></div>
      </div>`;
    if (paged) UI.pagination('rpPager', r.pagination, (page, limit) => { mx.page = page; mx.limit = limit; run(); });
  }

  function renderSummary(r) {
    out.innerHTML = `
      <div class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>Summary</h2><span class="grow"></span><span class="hint">${range()}</span></div>
        <div class="card-body"><div class="kpi-grid" style="margin-bottom:0">
          ${kpiCard('Revenue', UI.money(r.revenue), 'positive')}
          ${kpiCard('Collected', UI.money(r.collected), 'positive')}
          ${kpiCard('Deliveries', UI.qty(r.deliveries_count), '', `Delivered · ${UI.qty(r.cancelled_count)} cancelled`)}
          ${kpiCard('Outflow value', UI.money(r.outflow_value))}
        </div></div>
      </div>`;
  }

  function renderRevenue(rows) {
    const S = (k) => rows.reduce((s, x) => s + Number(x[k] || 0), 0);
    out.innerHTML = `
      <div class="card">
        <div class="card-head"><h2>Revenue by month</h2><span class="grow"></span><span class="hint">${range()}</span></div>
        <div class="card-body flush"><div class="tablewrap">
          <table class="grid">
            <thead><tr><th>Month</th><th class="num">Revenue</th><th class="num">Collected</th>
              <th class="num">Delivered</th><th class="num">All orders</th></tr></thead>
            <tbody>${rows.length ? rows.map(x => `<tr>
              <td>${UI.esc(x.ym)}</td>
              <td class="num">${UI.money(x.revenue)}</td>
              <td class="num">${UI.money(x.collected)}</td>
              <td class="num">${num(x.deliveries_count)}</td>
              <td class="num">${num(x.total_deliveries)}</td>
            </tr>`).join('') + `<tr>
              <td><strong>TOTAL</strong></td>
              <td class="num"><strong>${UI.money(S('revenue'))}</strong></td>
              <td class="num"><strong>${UI.money(S('collected'))}</strong></td>
              <td class="num"><strong>${num(S('deliveries_count'))}</strong></td>
              <td class="num"><strong>${num(S('total_deliveries'))}</strong></td>
            </tr>` : UI.emptyRow(5, 'No revenue data for this period.')}
            </tbody>
          </table>
        </div></div>
      </div>`;
  }

  /* Print: the matrix is reloaded with every row so the paper copy is complete */
  $('rpPrint').addEventListener('click', async () => {
    if (typeEl.value !== 'matrix') { window.print(); return; }
    if (!validRange()) return;
    try {
      const r = await wb.get('reports.php?' + matrixParams(true).toString());
      renderMatrix(r, false);
      window.print();
    } catch (ex) { UI.toast(ex.message, 'err'); return; }
    run(); /* back to the paged view */
  });

  const reset = () => { mx.page = 1; run(); };
  $('rpRun').addEventListener('click', reset);
  typeEl.addEventListener('change', reset);
  catEl.addEventListener('change', reset);
  searchEl.addEventListener('input', UI.debounce(reset, 300));

  await run();
})();
