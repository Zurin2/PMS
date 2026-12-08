#!/usr/bin/env node
/*
 * PMS — run the Postman collection without Postman or Newman.
 * Usage:  node scripts/postman_run.js [collection.json] [environment.json]
 * Needs Node 18+ (built-in fetch). Supports the parts of the Postman "pm"
 * test API that the PMS collection uses: pm.test, pm.expect, pm.response,
 * pm.environment / pm.variables. Cookies are kept between requests, like Postman.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const colFile = process.argv[2] || path.join(root, 'postman', 'PMS_API_Collection.json');
const envFile = process.argv[3] || path.join(root, 'postman', 'PMS_Local_Environment.json');
const collection = JSON.parse(fs.readFileSync(colFile, 'utf8'));
const envJson = JSON.parse(fs.readFileSync(envFile, 'utf8'));

const env = new Map();
(envJson.values || []).forEach(v => { if (v.enabled !== false) env.set(v.key, v.value); });
const fill = (s) => String(s).replace(/\{\{(\w+)\}\}/g, (m, k) => (env.has(k) ? String(env.get(k)) : m));

/* ---------- tiny chai-style expect ---------- */
const show = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };
const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
class Assertion {
  constructor(v, neg = false) { this.v = v; this.neg = neg; }
  get to() { return this; } get be() { return this; } get been() { return this; } get is() { return this; }
  get that() { return this; } get and() { return this; } get have() { return this; } get deep() { return this; }
  get not() { return new Assertion(this.v, !this.neg); }
  check(ok, msg) {
    if (Boolean(ok) === this.neg) throw new Error('expected ' + (this.neg ? 'NOT: ' : '') + msg);
    return new Assertion(this.v, false);
  }
  equal(e) { return this.check(this.v === e, `${show(this.v)} to equal ${show(e)}`); }
  eql(e) { return this.check(show(this.v) === show(e), `${show(this.v)} to deeply equal ${show(e)}`); }
  above(n) { return this.check(this.v > n, `${show(this.v)} to be above ${n}`); }
  below(n) { return this.check(this.v < n, `${show(this.v)} to be below ${n}`); }
  get at() { return this; }
  least(n) { return this.check(this.v >= n, `${show(this.v)} to be at least ${n}`); }
  most(n) { return this.check(this.v <= n, `${show(this.v)} to be at most ${n}`); }
  match(re) { return this.check(re.test(String(this.v)), `${show(this.v)} to match ${re}`); }
  include(x) {
    const ok = typeof this.v === 'string' ? this.v.includes(String(x)) : Array.isArray(this.v) && this.v.includes(x);
    return this.check(ok, `${show(this.v).slice(0, 200)} to include ${show(x)}`);
  }
  property(k) { return this.check(this.v != null && Object.prototype.hasOwnProperty.call(this.v, k), `object to have property "${k}"`); }
  lengthOf(n) { return this.check(this.v != null && this.v.length === n, `length ${this.v && this.v.length} to be ${n}`); }
  oneOf(list) { return this.check(list.includes(this.v), `${show(this.v)} to be one of ${show(list)}`); }
  a(t) { return this.check(typeOf(this.v) === t, `${show(this.v)} to be a ${t}`); }
  an(t) { return this.a(t); }
  get true() { return this.check(this.v === true, `${show(this.v)} to be true`); }
  get false() { return this.check(this.v === false, `${show(this.v)} to be false`); }
  get ok() { return this.check(Boolean(this.v), `${show(this.v)} to be truthy`); }
  get empty() {
    const v = this.v;
    const empty = v == null || (typeof v === 'string' || Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);
    return this.check(empty, `${show(v)} to be empty`);
  }
}

/* ---------- cookie jar (name=value per host, enough for PMS_SESSION) ---------- */
const jar = new Map();
function saveCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  list.forEach(c => {
    const [pair, ...attrs] = c.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim(), value = pair.slice(i + 1).trim();
    const expired = attrs.some(a => /^\s*expires=/i.test(a) && Date.parse(a.split('=')[1]) < Date.now()) ||
      attrs.some(a => /^\s*max-age=\s*0/i.test(a)) || value === 'deleted' || value === '';
    if (expired) jar.delete(name); else jar.set(name, value);
  });
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

function runScript(code, pm) {
  if (!code) return;
  // eslint-disable-next-line no-new-func
  new Function('pm', code)(pm);
}

(async () => {
  let pass = 0, fail = 0, reqs = 0, reqFail = 0;
  const failures = [];
  for (const folder of collection.item) {
    console.log('\n' + folder.name);
    for (const item of folder.item) {
      reqs++;
      const results = [];
      const pmBase = {
        environment: { get: k => env.get(k), set: (k, v) => env.set(k, v), unset: k => env.delete(k), has: k => env.has(k) },
        variables: { get: k => env.get(k), set: (k, v) => env.set(k, v), replaceIn: s => fill(s) },
        expect: (v) => new Assertion(v),
        test: (name, fn) => {
          try { fn(); results.push([true, name]); } catch (e) { results.push([false, name, e.message]); }
        }
      };
      pmBase.collectionVariables = pmBase.variables;
      const script = (listen) => (item.event || []).filter(e => e.listen === listen).map(e => [].concat(e.script.exec).join('\n')).join('\n');

      try {
        runScript(script('prerequest'), pmBase);
        const rq = item.request;
        const url = fill(typeof rq.url === 'string' ? rq.url : rq.url.raw);
        const headers = {};
        (rq.header || []).forEach(h => { if (!h.disabled) headers[h.key] = fill(h.value); });
        if (jar.size) headers.Cookie = cookieHeader();
        const opts = { method: rq.method, headers, redirect: 'manual' };
        if (rq.body && rq.body.mode === 'raw' && rq.method !== 'GET') opts.body = fill(rq.body.raw);
        const t0 = Date.now();
        const res = await fetch(url, opts);
        const text = await res.text();
        saveCookies(res);
        const response = {
          code: res.status, status: res.statusText, responseTime: Date.now() - t0,
          headers: { get: (n) => res.headers.get(n) },
          text: () => text,
          json: () => JSON.parse(text),
          to: { have: {
            status: (n) => { if (res.status !== n) throw new Error(`expected status ${n} but got ${res.status} ${text.slice(0, 160)}`); },
            header: (n) => { if (!res.headers.has(n)) throw new Error(`expected header ${n}`); }
          } }
        };
        runScript(script('test'), { ...pmBase, response });
      } catch (e) {
        results.push([false, 'request/script error', e.message]);
      }
      const bad = results.filter(r => !r[0]);
      if (bad.length) reqFail++;
      console.log(`  ${bad.length ? '✗' : '✓'} ${item.name}`);
      results.forEach(([ok, name, msg]) => {
        if (ok) pass++;
        else { fail++; failures.push(`${folder.name} › ${item.name} › ${name}: ${msg}`); console.log(`      ✗ ${name} — ${msg}`); }
      });
    }
  }
  console.log(`\nRequests: ${reqs} (${reqFail} with failures)   Tests: ${pass} passed / ${fail} failed`);
  if (failures.length) { console.log('\nFailures:'); failures.forEach(f => console.log(' - ' + f)); }
  process.exit(fail ? 1 : 0);
})();
