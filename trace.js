/* Learning tool, off unless GB_TRACE=1: writes down the shape of what Skyward, ClassLink and
   Canvas answer during one refresh, so slow page loads can be replaced with plain requests.
   Shapes only: masked paths, parameter and JSON key names, sizes, counts, seconds. Never a value,
   an id, a query string, a grade or a name. */
const WORD = /^[A-Za-z][A-Za-z_-]{0,39}(\.(js|css|aspx|ashx|json|html?|svg|woff2?))?$/;
/* '/a/12345/b?x=1' → '/a/*' + '/b'. Anything that isn't a plain word is starred. */
export function maskUrl(u, hide = []) {
  try {
    const x = new URL(u), bad = s => hide.some(h => h && s.toLowerCase().includes(h));
    const host = x.host.replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, '*').split('.').map(p => (bad(p) ? '*' : p)).join('.');
    return host + x.pathname.split('/').map(p => (!p || (WORD.test(p) && !bad(p)) ? p : '*')).join('/');
  } catch { return '?'; }
}
const KEY = k => /^[A-Za-z_$][\w$.[\]-]{0,48}$/.test(k) && !/^[A-Z\d_]{4,}$/.test(k) && !/\d{3}/.test(k);
export const keysOf = (ks, hide = []) => { const all = [...ks], ok = all.filter(k => KEY(k) && !hide.some(h => h && k.toLowerCase().includes(h))); return [...new Set(ok)].slice(0, 24).concat(ok.length < all.length ? ['+' + (all.length - ok.length)] : []); };
/* {a:{b:1},c:[{d:2}]} → {"a":{"b":0},"c":[1,{"d":0}]}: keys and lengths, no values. */
export function shapeOf(v, depth = 3, hide = []) {
  if (Array.isArray(v)) return v.length && depth > 0 ? [v.length, shapeOf(v[0], depth - 1, hide)] : [v.length];
  if (v && typeof v === 'object') {
    if (depth <= 0) return '{}';
    const o = {};
    for (const k of keysOf(Object.keys(v), hide)) o[k] = k in v ? shapeOf(v[k], depth - 1, hide) : 0;
    return o;
  }
  return typeof v === 'string' ? 's' : 0;
}
const n = (s, re) => (s.match(re) || []).length;
export const htmlShape = t => ({ tables: n(t, /<table\b/gi), rows: n(t, /<tr\b/gi), cells: n(t, /<td\b/gi), buttons: n(t, /<button\b/gi), links: n(t, /<a\b/gi), forms: n(t, /<form\b/gi), scripts: n(t, /<script\b/gi), pct: n(t, /\d(\.\d+)?\s?%/g), dates: n(t, /\b\d{1,2}\/\d{1,2}\/20\d\d\b/g) });

/* Runs in the page: how its links and buttons are wired. Attribute names, the masked class and
   the names of the functions a click calls; every quoted text and number is blanked first. */
const WIRING = sel => {
  const blank = v => String(v).replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "'…'").replace(/\d+/g, '#').slice(0, 160), seen = {};
  for (const e of document.querySelectorAll(sel)) {
    const own = [...e.attributes].map(a => a.name).filter(n => /^[a-z][a-z-]*$/.test(n)).sort();
    const href = e.getAttribute('href') || '', click = e.getAttribute('onclick') || '';
    const key = JSON.stringify({ tag: e.tagName, attrs: own, cls: String(e.className || '').replace(/\d+/g, '#').slice(0, 120), click: click ? blank(click) : undefined, href: !href ? undefined : /^javascript:/i.test(href) ? blank(href) : href[0] === '#' ? '#' : 'address' });
    seen[key] = (seen[key] || 0) + 1;
  }
  return Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, count]) => ({ count, ...JSON.parse(k) }));
};

export function startTrace(ctx, username) {
  const t0 = Date.now(), out = [], waits = [];
  const hide = String(username || '').toLowerCase().split(/[^a-z]+/).filter(p => p.length > 2);
  let phase = '';
  const onResponse = r => {
    const q = r.request(), kind = q.resourceType();
    if (!/^(document|xhr|fetch)$/.test(kind) || out.length > 120) return;
    const e = { t: Math.round((Date.now() - t0) / 100) / 10, phase, m: q.method(), kind, status: r.status(), at: maskUrl(q.url(), hide) };
    out.push(e);
    waits.push((async () => {
      const u = new URL(q.url()), body = q.postData();
      if (u.search) e.query = keysOf(u.searchParams.keys(), hide);
      const h = q.headers();
      e.heads = Object.keys(h).filter(k => /^x-|token|requested/i.test(k)).slice(0, 8);
      if (!e.heads.length) delete e.heads;
      if (body) { let j = null; try { j = JSON.parse(body); } catch { /* a form */ } e.body = j ? shapeOf(j, 3, hide) : keysOf(new URLSearchParams(body).keys(), hide); }
      if (e.status >= 300 && e.status < 400) return;
      const type = String(r.headers()['content-type'] || '').split(';')[0], text = await r.text();
      e.type = type; e.kb = Math.round(text.length / 102.4) / 10;
      if (/json/.test(type)) { try { e.json = shapeOf(JSON.parse(text.replace(/^while\(1\);/, '')), 3, hide); } catch { /* not JSON */ } }
      else if (/html/.test(type)) e.html = htmlShape(text);
    })().catch(() => {}));
  };
  ctx.on('response', onResponse);
  return {
    phase: p => { phase = p; },
    note: (what, o) => { out.push({ t: Math.round((Date.now() - t0) / 100) / 10, phase, note: what, ...o }); },
    wiring: async (page, what, sel) => { for (const w of await page.evaluate(WIRING, sel)) out.push({ phase, note: what, ...w }); },
    end: async () => {
      ctx.off('response', onResponse);
      await Promise.race([Promise.all(waits), new Promise(r => setTimeout(r, 3000))]);
      for (const e of out) console.log('trace ' + JSON.stringify(e).slice(0, 1800));
    }
  };
}
