/* Parses Playwright accessibility snapshots (the YAML-like text from locator.ariaSnapshot()).
   Reading the page by roles and names, the way a screen reader does, keeps working even when
   Skyward changes its HTML tags or CSS classes. */

const LINE = /^(\s*)- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?(?: \[[^\]]*\])*:?\s*(.*)$/;
const unq = s => s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
export const clean = s => String(s || '').replace(/\bBlank\b/g, '').replace(/\s+/g, ' ').trim();

export function parseTree(text) {
  const root = { role: 'root', name: '', kids: [], depth: -1 };
  const stack = [root];
  for (let raw of String(text || '').split('\n')) {
    const q = raw.match(/^(\s*)- '(.*)'(:?)\s*$/);
    if (q) raw = q[1] + '- ' + q[2].replace(/''/g, "'") + q[3];
    const m = raw.match(LINE);
    if (!m) continue;
    const depth = m[1].length;
    const node = { role: m[2], name: m[3] != null ? unq(m[3]) : '', text: m[4] || '', kids: [], depth };
    if (!node.name && node.text && !/^\/url:/.test(raw.trim().slice(2))) node.name = unq(node.text.replace(/^"(.*)"$/, '$1'));
    while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop();
    stack[stack.length - 1].kids.push(node);
    stack.push(node);
  }
  return root;
}
export function walk(n, fn) { fn(n); n.kids.forEach(k => walk(k, fn)); }
export function find(n, pred) { const out = []; walk(n, x => { if (pred(x)) out.push(x); }); return out; }
export function nameOf(n) {
  if (n.name) return n.name;
  const parts = [];
  walk(n, x => { if (x !== n && x.kids.length === 0 && x.name && !/^(img|url)$/.test(x.role)) parts.push(x.name); });
  return parts.join(' ');
}
const CELL = r => /^(cell|gridcell|columnheader|rowheader)$/.test(r);
export function rowsOf(tree) {
  return find(tree, n => n.role === 'row').map(r => ({
    name: r.name,
    cells: r.kids.filter(k => CELL(k.role)).map(c => ({
      text: clean(nameOf(c)),
      link: find(c, x => x.role === 'link').length > 0,
      button: find(c, x => x.role === 'button').length > 0,
      imgs: find(c, x => x.role === 'img').map(x => x.name).join(' ')
    }))
  })).filter(r => r.cells.length);
}

const PERIOD = /^(NW\d|SE\d|S\d|FIN|FN|Q\d|T\d|EX\d|PR\d|E\d)\b/i;
export function periodLabel(h) { const m = clean(h).match(/\b(NW\d|SE\d|S\d|FIN|FN|Q\d|T\d|EX\d|PR\d|E\d)\b/i); return m ? m[1].toUpperCase() : null; }

/* Student Grades page → header labels + class rows */
export function parseGrades(text) {
  const rows = rowsOf(parseTree(text));
  let heads = null;
  for (const r of rows) {
    const t = r.cells.map(c => c.text);
    if (t.some(x => /\bclass\b/i.test(x)) && t.filter(x => periodLabel(x)).length >= 1) {
      heads = t.map(x => /\bclass\b/i.test(x) ? 'Class' : /missing/i.test(x) ? 'Missing' : (periodLabel(x) || x));
      break;
    }
  }
  if (!heads) {
    const ch = find(parseTree(text), n => n.role === 'columnheader').map(n => clean(nameOf(n)));
    if (ch.some(x => /\bclass\b/i.test(x)) && ch.some(x => periodLabel(x))) {
      const from = ch.findIndex(x => /\bclass\b/i.test(x));
      heads = ch.slice(from).map(x => /\bclass\b/i.test(x) ? 'Class' : /missing/i.test(x) ? 'Missing' : (periodLabel(x) || x));
      const last = heads.findIndex((x, i) => i > 0 && /^Class$/.test(x));
      if (last > 0) heads = heads.slice(0, last);
    }
  }
  if (!heads) return { heads: null, rows: [] };
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (r.cells.length < heads.length - 1 || !r.cells[0].button && !/period/i.test(r.cells[0].text)) continue;
    if (/^class\b/i.test(r.cells[0].text) || r.cells.some(c => /^(NW|SE|S|Q|T)\d\b/.test(c.text) && !c.link)) continue;
    const full = r.cells[0].text;
    const pm = full.match(/^(.*?)\s*(Period\b.*)$/i);
    const name = (pm ? pm[1] : full).trim();
    const sub = pm ? pm[2].trim() : '';
    const key = name + '|' + sub;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const off = heads.length - r.cells.length;
    const vals = {};
    r.cells.forEach((c, i) => { const h = heads[i + off]; if (h && i > 0) vals[h] = { text: c.text, link: c.link, button: c.button, idx: i }; });
    out.push({ name, sub, cell0: full, vals });
  }
  return { heads, rows: out };
}

const DATE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;
const PTS = /([\d.]+|\*)\s*\/\s*([\d.]+)/;
/* Progress Report page → teacher, overall %, categories, assignments */
export function parseReport(text) {
  const tree = parseTree(text);
  let teacher = '', pct = null, start = '', end = '', seenTable = false;
  walk(tree, n => {
    if (n.role === 'table' || n.role === 'grid') seenTable = true;
    if (seenTable) return;
    const nm = clean(n.name);
    if (!teacher && n.role === 'link' && nm && !/calculation|grading|print|scale|skip|home|message|task|new window|favorite|^(close|back|cancel|ok|view|details?|comments?|attempts?)$/i.test(nm)) teacher = nm;
    const pm = nm.match(/(?:^|\s)(\d{1,3}(?:\.\d+)?)\s*%(?:\s|$)/);
    if (pct == null && pm) pct = parseFloat(pm[1]);
    const r = nm.match(/(\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
    if (r && !start) { start = r[1]; end = r[2]; }
  });
  const asg = [], cats = [];
  let cat = '';
  for (const r of rowsOf(tree)) {
    const t = r.cells.map(c => c.text);
    if (t.length < 4 || t.some(x => /^description$/i.test(x))) continue;
    const di = t.findIndex(x => DATE.test(x));
    const pi = t.findIndex(x => PTS.test(x) && !DATE.test(x));
    const si = t.findIndex(x => /%$/.test(x));
    const desc = t.find((x, i) => i !== di && i !== pi && i !== si && x && !/^\d+$/.test(x)) || '';
    let e = null, p = null;
    if (pi >= 0) { const m = t[pi].match(PTS); if (m) { e = m[1] === '*' ? null : parseFloat(m[1]); p = parseFloat(m[2]); } }
    if (di < 0) {
      cat = desc || 'Other';
      cats.push({ name: cat, weight: null, pct: si >= 0 ? parseFloat(t[si]) : null, e, p });
      continue;
    }
    const flags = (r.cells[0] ? r.cells[0].text + ' ' + r.cells[0].imgs : '') + ' ' + r.name;
    const score = si >= 0 ? t[si] : '';
    asg.push({
      d: t[di], n: desc, cat, g: score, pct: /\d/.test(score) ? parseFloat(score) : null, e, p,
      miss: /missing/i.test(flags), nc: /no ?count|exempt|excused/i.test(flags), abs: /absent/i.test(flags)
    });
  }
  return { teacher, pct, start, end, cats, asg };
}

/* Calculations dialog → category weights */
export function parseWeights(text) {
  const out = [];
  for (const r of rowsOf(parseTree(text))) {
    const t = r.cells.map(c => c.text);
    if (t.length >= 2 && t[0] && /^\d+(\.\d+)?$/.test(t[1])) out.push({ name: t[0], weight: parseFloat(t[1]) });
  }
  return out;
}

const DAYISH = /\b\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?\b/;
/* Attendance page → { heads, rows, empty }. Rows are plain cell text. A date cell that spans
   several rows (rowspan) shows up only in the first one, so shorter rows borrow the leading
   cells of the row above. */
export function parseAttendance(text) {
  const tree = parseTree(text);
  const rows = rowsOf(tree).map(r => r.cells.map(c => c.text.slice(0, 80)));
  const heads = rows.find(t => t.length >= 2 && t.some(x => /^date\b/i.test(x)) && !t.some(x => DAYISH.test(x))) || null;
  const out = [];
  let prev = null;
  for (let t of rows) {
    if (t === heads || heads && t.join('|') === heads.join('|')) continue;
    const dated = t.some(x => DAYISH.test(x));
    if (!dated) {
      if (!prev || !heads || !t.length || t.length >= heads.length) continue;
      t = prev.slice(0, heads.length - t.length).concat(t);
    }
    out.push(t);
    prev = t;
    if (out.length >= 400) break;
  }
  let empty = false;
  if (!out.length) walk(tree, n => { if (/no (attendance|records|absences|data)|nothing to (show|display)/i.test(n.name)) empty = true; });
  return { heads, rows: out, empty };
}

const YEAR = /\b((?:19|20)\d\d)\s*[-–\/]\s*((?:19|20)?\d\d)\b/;
const isHead = r => r.kids.some(k => k.role === 'columnheader') && !r.kids.some(k => k.role === 'cell' || k.role === 'gridcell');
/* Any page of tables → [{ title, heads, rows }] in page order. title is the nearest heading or
   school-year text above the table. A header-only table followed by a table without headers
   (Skyward splits some grids that way) counts as one table. Cell text is cut to `max`. */
export function parseTables(text, max = 120) {
  const tree = parseTree(text);
  const out = [];
  let title = '';
  const visit = n => {
    if (n.role === 'table' || n.role === 'grid') {
      const rows = find(n, x => x.role === 'row');
      let heads = null;
      const body = [];
      rows.forEach(r => {
        const cells = r.kids.filter(k => CELL(k.role)).map(c => clean(nameOf(c)).slice(0, max));
        if (!cells.length || cells.every(c => !c)) return;
        if (!heads && isHead(r)) heads = cells; else body.push(cells);
      });
      const prev = out[out.length - 1];
      /* Some pages mark header cells as plain cells: a first row of short labels, with no dates
         or numbers, followed by other rows, is the header. */
      if (!heads && body.length > 1 && !(prev && !prev.rows.length && prev.heads) && body[0].every(c => c.length <= 40 && !DAYISH.test(c) && !/^[\d.%\s\/-]+$/.test(c))) heads = body.shift();
      if (!heads && prev && !prev.rows.length && prev.heads) prev.rows = body;
      else if (heads || body.length) out.push({ title, heads, rows: body.slice(0, 400) });
      return;
    }
    const nm = clean(n.name);
    if (n.role === 'heading' && nm) title = nm.slice(0, 120);
    else if (nm && YEAR.test(nm) && nm.length <= 120 && !n.kids.length) title = nm;
    n.kids.forEach(visit);
  };
  visit(tree);
  return out;
}
const COURSE = /course|class|description|subject|section/i;
/* Academic history page → { years: [{ year, title, heads, rows }], empty }. A table belongs to
   the school year in its title, or each row to the year in a "Year" column. */
export function parseHistory(text) {
  const years = [];
  const add = (year, title, heads, row) => {
    let y = years.find(x => x.year === year && x.title === title);
    if (!y) years.push(y = { year, title, heads, rows: [] });
    y.rows.push(row);
  };
  for (const t of parseTables(text)) {
    if (!t.heads || !t.heads.some(h => COURSE.test(h))) continue;
    const yi = t.heads.findIndex(h => /^(school )?year$/i.test(h));
    const tm = t.title.match(YEAR);
    t.rows.forEach(r => {
      const ym = yi >= 0 ? String(r[yi] || '').match(YEAR) : null;
      const m = ym || tm;
      const year = m ? m[1] + '-' + (m[2].length === 2 ? m[1].slice(0, 2) + m[2] : m[2]) : '';
      if (r.some(c => c)) add(year, t.title, t.heads, r);
    });
  }
  let empty = false;
  if (!years.length) walk(parseTree(text), n => { if (/no (academic )?history|no (records|courses|grades)|nothing to (show|display)/i.test(n.name)) empty = true; });
  return { years: years.slice(0, 12), empty };
}
/* Messages page → { heads, rows, empty }. Prefers a table with From/Subject/Date columns;
   otherwise each list item becomes a one-cell row. */
const MONTHDAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i;
const dated = s => DAYISH.test(s) || MONTHDAY.test(s);
/* Safe shape of the biggest table, for logs: per row the number of cells, the text length and
   whether it holds a date. No text. */
export function tableShape(text, lengths = true) {
  const tables = find(parseTree(text), n => n.role === 'table' || n.role === 'grid');
  if (!tables.length) return null;
  const big = tables.map(t => rowsOf(t)).sort((a, b) => b.length - a.length)[0];
  return big.slice(0, 8).map(r => ({ c: r.cells.length, ...(lengths ? { n: r.cells.map(x => x.text.length) } : {}), d: r.cells.some(x => dated(x.text)) ? 1 : 0, l: r.cells.some(x => x.link) ? 1 : 0, b: r.cells.some(x => x.button) ? 1 : 0 }));
}
export function parseMessages(text) {
  const t = parseTables(text, 400).find(x => x.heads && x.heads.some(h => /from|sender|subject|message|title|teacher/i.test(h)));
  if (t) return { heads: t.heads, rows: t.rows.slice(0, 100), empty: false };
  const tree = parseTree(text);
  let rows = find(tree, n => n.role === 'listitem' || n.role === 'article').map(n => [clean(nameOf(n)).slice(0, 400)]).filter(r => r[0] && dated(r[0]));
  /* Skyward Qmlativ lists messages as a one-column table: each row's single cell holds the
     sender, subject, date and preview together. */
  if (!rows.length) rows = rowsOf(tree).filter(r => r.cells.length === 1).map(r => [r.cells[0].text.slice(0, 400)]).filter(r => r[0].length >= 12 && dated(r[0]));
  let empty = false;
  if (!rows.length) walk(tree, n => { if (/no (new )?messages|inbox is empty|nothing to (show|display)/i.test(n.name)) empty = true; });
  return { heads: rows.length ? ['Message'] : null, rows: rows.slice(0, 100), empty };
}
