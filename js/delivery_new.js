/* PMS — New Delivery: fulfillment form (DIRECT/BIDDING) + line items with
   live available / after-delivery stock, and a proof of reduced stock */
(async () => {
  UI.shell('deliveries', 'New Delivery');
  await UI.guard();
  const content = document.getElementById('content');
  const { REQ, OPT } = UI;

  content.innerHTML = `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Delivery details</h2></div>
      <div class="card-body">
        <div class="form-grid">
          <div class="field">
            <label class="fl" for="dnCust">Customer ${REQ}</label>
            <select id="dnCust"><option value="">Loading…</option></select>
          </div>
          <div class="field">
            <label class="fl" for="dnDate">Delivery date ${REQ}</label>
            <input type="date" id="dnDate" value="${UI.today()}">
          </div>
          <div class="field">
            <label class="fl" for="dnReceipt">Receipt no <span class="opt-tag">(Auto-generated)</span></label>
            <input type="text" id="dnReceipt" value="Assigned when saved (DR-YYYY-####)" readonly disabled>
          </div>
        </div>
        <div class="field">
          <label class="fl">Order type ${REQ}</label>
          <label style="margin-right:18px"><input type="radio" name="dnOtype" value="DIRECT" checked> DIRECT</label>
          <label id="dnBidLbl"><input type="radio" name="dnOtype" value="BIDDING"> BIDDING</label>
          <div class="hint" id="dnBidHint"></div>
        </div>
        <div class="form-grid" id="dnDirect">
          <div class="field"><label class="fl" for="dnPo">PO number ${REQ}</label>
            <input type="text" id="dnPo" maxlength="40"></div>
          <div class="field"><label class="fl" for="dnPoDate">PO date ${REQ}</label>
            <input type="date" id="dnPoDate"></div>
        </div>
        <div class="form-grid" id="dnBid" style="display:none">
          <div class="field"><label class="fl" for="dnBidRef">Bid ref no ${REQ}</label>
            <input type="text" id="dnBidRef" maxlength="40"></div>
          <div class="field"><label class="fl" for="dnDeadline">Delivery deadline ${REQ}</label>
            <input type="date" id="dnDeadline"></div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>Line items</h2>
        <span class="grow"></span>
        <button class="btn ghost" type="button" id="dnAddItem">＋ Add item</button>
      </div>
      <div class="card-body flush"><div class="tablewrap">
        <table class="grid">
          <thead><tr>
            <th style="width:34%">Item ${REQ}</th><th class="num">Available</th><th style="width:11%">Qty ${REQ}</th>
            <th style="width:14%">Unit price ${REQ}</th><th class="num">After delivery</th>
            <th class="num">Line total</th><th></th>
          </tr></thead>
          <tbody id="dnRows"></tbody>
        </table>
      </div></div>
      <div class="card-body" style="display:flex;justify-content:flex-end;align-items:center;gap:18px;border-top:1px solid var(--line);flex-wrap:wrap">
        <span class="field-err" id="dnErr" style="margin:0 auto 0 0"></span>
        <span class="lbl" style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:var(--muted)">Total</span>
        <strong style="font-size:16px" id="dnTotal">₱0.00</strong>
        <button class="btn primary" id="dnSubmit" type="button">Create Delivery</button>
      </div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const custSel = $('dnCust');
  const rowsEl = $('dnRows');
  const submitBtn = $('dnSubmit');
  const err = $('dnErr');

  let custs = [];
  let items = [];
  const itemsById = new Map();

  /* ---- Reference data ---- */
  const [cs, it] = await Promise.allSettled([
    wb.get('customers.php?mode=options'),
    wb.get('items.php?mode=options&status=ACTIVE')
  ]);
  if (cs.status === 'fulfilled') {
    custs = UI.rows(cs.value);
    const opts = (type) => custs.filter(c => c.customer_type === type)
      .map(c => `<option value="${Number(c.customer_id)}">${UI.esc(c.name)}</option>`).join('');
    custSel.innerHTML = `<option value="">— select customer —</option>
      <optgroup label="SCHOOL">${opts('SCHOOL')}</optgroup>
      <optgroup label="OFFICE">${opts('OFFICE')}</optgroup>`;
  } else { UI.toast(cs.reason.message, 'err'); }
  if (it.status === 'fulfilled') {
    items = UI.rows(it.value);
    items.forEach(i => itemsById.set(Number(i.item_id), i));
  } else { UI.toast(it.reason.message, 'err'); }

  const itemOpts = items.map(i =>
    `<option value="${Number(i.item_id)}">${UI.esc(i.item_code)} — ${UI.esc(i.name)}</option>`).join('');

  /* ---- Order type toggle; BIDDING is for OFFICE customers only ---- */
  const orderType = () => document.querySelector('input[name="dnOtype"]:checked')?.value;
  const applyType = () => {
    const t = orderType();
    $('dnDirect').style.display = t === 'DIRECT' ? '' : 'none';
    $('dnBid').style.display = t === 'BIDDING' ? '' : 'none';
  };
  const applyCustomer = () => {
    const c = custs.find(x => Number(x.customer_id) === Number(custSel.value));
    const bid = document.querySelector('input[name="dnOtype"][value="BIDDING"]');
    const school = c && c.customer_type === 'SCHOOL';
    bid.disabled = !!school;
    $('dnBidLbl').style.opacity = school ? '.5' : '';
    $('dnBidHint').textContent = school ? 'BIDDING orders are for OFFICE customers only — this customer is a SCHOOL.' : '';
    if (school && bid.checked) {
      document.querySelector('input[name="dnOtype"][value="DIRECT"]').checked = true;
      applyType();
    }
  };
  document.querySelectorAll('input[name="dnOtype"]').forEach(r => r.addEventListener('change', applyType));
  custSel.addEventListener('change', applyCustomer);

  /* ---- Line item rows ---- */
  function addItemRow() {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><select class="dn-item" aria-label="Item"><option value="">— select item —</option>${itemOpts}</select></td>
      <td class="num dn-avail">—</td>
      <td><input type="number" class="dn-qty" min="1" step="1" value="1" aria-label="Quantity"></td>
      <td><input type="number" class="dn-price" min="0" step="0.01" value="0" aria-label="Unit price"></td>
      <td class="num dn-after">—</td>
      <td class="num dn-line">₱0.00</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn sm" type="button" data-rm title="Remove row">✕</button></td>`;
    rowsEl.appendChild(tr);
  }

  function recalc() {
    let total = 0;
    rowsEl.querySelectorAll('tr').forEach(tr => {
      const item = itemsById.get(Number(tr.querySelector('.dn-item').value));
      const q = Number(tr.querySelector('.dn-qty').value) || 0;
      const pr = Number(tr.querySelector('.dn-price').value) || 0;
      const line = q * pr;
      tr.querySelector('.dn-line').textContent = UI.money(line);
      if (item) {
        const avail = Number(item.stock_on_hand) || 0;
        const after = avail - q;
        tr.querySelector('.dn-avail').textContent = `${UI.qty(avail)} ${item.unit}`;
        tr.querySelector('.dn-after').innerHTML = after < 0
          ? `<span class="tag-low" title="Quantity is more than the stock available">${UI.qty(after)} (short)</span>`
          : (after <= Number(item.low_stock_level)
              ? `<span class="tag-low" title="At or below the low-stock level">${UI.qty(after)}</span>`
              : UI.qty(after));
      } else {
        tr.querySelector('.dn-avail').textContent = '—';
        tr.querySelector('.dn-after').textContent = '—';
      }
      total += line;
    });
    $('dnTotal').textContent = UI.money(total);
  }

  $('dnAddItem').addEventListener('click', () => { addItemRow(); recalc(); });
  rowsEl.addEventListener('change', (e) => {
    if (!e.target.classList.contains('dn-item')) return;
    const item = itemsById.get(Number(e.target.value));
    if (item) e.target.closest('tr').querySelector('.dn-price').value = Number(item.unit_price).toFixed(2);
    recalc();
  });
  rowsEl.addEventListener('input', (e) => {
    if (e.target.classList.contains('dn-qty') || e.target.classList.contains('dn-price')) recalc();
  });
  rowsEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rm]');
    if (!b) return;
    b.closest('tr').remove();
    if (!rowsEl.querySelector('tr')) addItemRow();
    recalc();
  });

  addItemRow();
  recalc();

  /* ---- Submit ---- */
  const fail = (msg) => { err.textContent = msg; UI.toast(msg, 'warn'); };

  submitBtn.addEventListener('click', async () => {
    err.textContent = '';
    const customer_id = Number(custSel.value);
    if (!customer_id) return fail('Choose a customer.');
    const delivery_date = $('dnDate').value;
    if (!delivery_date) return fail('Delivery date is required.');
    const order_type = orderType() || '';
    if (!order_type) return fail('Order type is required.');

    const body = { customer_id, delivery_date, order_type, items: [] };
    if (order_type === 'DIRECT') {
      body.po_number = $('dnPo').value.trim();
      body.po_date = $('dnPoDate').value;
      if (!body.po_number || !body.po_date) return fail('PO number and PO date are required for DIRECT orders.');
    } else {
      body.bid_ref_no = $('dnBidRef').value.trim();
      body.delivery_deadline = $('dnDeadline').value;
      if (!body.bid_ref_no || !body.delivery_deadline) return fail('Bid ref no and delivery deadline are required for BIDDING orders.');
    }

    const seen = new Set();
    for (const tr of rowsEl.querySelectorAll('tr')) {
      const item_id = Number(tr.querySelector('.dn-item').value);
      if (!item_id) return fail('Choose an item in every line.');
      const qRaw = tr.querySelector('.dn-qty').value.trim();
      const pRaw = tr.querySelector('.dn-price').value.trim();
      if (!/^\d+$/.test(qRaw) || Number(qRaw) < 1) return fail('Quantity must be a whole number of 1 or more.');
      if (!/^\d+(\.\d{1,2})?$/.test(pRaw)) return fail('Unit price must be 0 or more, with at most 2 decimals.');
      if (seen.has(item_id)) return fail('The same item appears twice — combine it into one line.');
      seen.add(item_id);
      const item = itemsById.get(item_id);
      if (item && Number(qRaw) > Number(item.stock_on_hand)) {
        return fail(`Not enough stock for ${item.item_code}: ${UI.qty(item.stock_on_hand)} available.`);
      }
      body.items.push({ item_id, quantity: Number(qRaw), unit_price: Number(pRaw) });
    }
    if (!body.items.length) return fail('Add at least one line item.');

    submitBtn.disabled = true;
    try {
      const r = await wb.post('deliveries.php', body);
      UI.toast('Delivery created');
      const ups = r.stock_updates || [];
      content.innerHTML = `
        <div class="card" style="max-width:760px">
          <div class="card-body">
            <h2 style="margin-bottom:6px">Delivery created</h2>
            <p style="color:var(--ink-2)">Receipt <strong>${UI.esc(r.receipt_no ?? '')}</strong> is ready to print.</p>
          </div>
          <div class="card-head"><h2>Inventory Reduced</h2></div>
          <div class="tablewrap"><table class="grid">
            <thead><tr><th>Item code</th><th>Name</th><th class="num">Delivered</th><th class="num">Remaining stock</th></tr></thead>
            <tbody>${ups.map(u => `<tr>
                <td class="mono">${UI.esc(u.item_code)}</td>
                <td>${UI.esc(u.name)}</td>
                <td class="num">−${UI.qty(u.delivered_qty)}</td>
                <td class="num"><strong>${UI.qty(u.remaining_stock)}</strong></td></tr>`).join('')
              || UI.emptyRow(4, 'No stock changes reported.')}</tbody>
          </table></div>
          <div class="cart-summary">
            <span>${ups.length} item${ups.length === 1 ? '' : 's'} · ${UI.qty(ups.reduce((s, u) => s + u.delivered_qty, 0))} units delivered</span>
            <span class="grow"></span>
            <a class="btn primary" href="api/receipt.php?id=${Number(r.delivery_id)}" target="_blank" rel="noopener">Open Receipt</a>
            <button class="btn" type="button" id="dnAgain">New Delivery</button>
            <a class="btn" href="deliveries.html">Back to Deliveries</a>
          </div>
        </div>`;
      // Reload the page so the next delivery starts from fresh stock figures
      $('dnAgain').addEventListener('click', () => location.reload());
    } catch (ex) {
      err.textContent = ex.message; /* 409 insufficient stock / office-only bidding surfaced */
      UI.toast(ex.message, 'err');
      submitBtn.disabled = false;
    }
  });
})();
