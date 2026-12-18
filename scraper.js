import { chromium } from 'playwright';

export class AuthError extends Error {}
export class ScrapeError extends Error {}

const LAUNCHPAD = process.env.GB_LAUNCHPAD || 'https://launchpad.classlink.com/pisd';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const clean = s => String(s || '').replace(/\bBlank\b/g, '').replace(/\s+/g, ' ').trim();
const num = s => { const m = String(s || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : null; };
export const isDetailPeriod = l => /^NW\d/i.test(l) || /^(Q|T|P)\d/i.test(l);

/* Runs inside the Student Grades page. Reads the header labels and every class row. */
export function readGradesGrid() {
  const txt = n => (n ? (n.innerText || n.textContent || '') : '').replace(/\bBlank\b/g, '').replace(/\s+/g, ' ').trim();
  const cellsOf = r => Array.from(r.querySelectorAll(':scope > td, :scope > th, :scope > [role=cell], :scope > [role=gridcell], :scope > [role=columnheader], :scope > [role=rowheader]'));
  const rows = Array.from(document.querySelectorAll('main tr, main [role=row]'));
  let heads = null;
  for (const r of rows) {
    const t = cellsOf(r).map(txt);
    if (t.some(x => /^class$/i.test(x)) && t.some(x => /^(NW|Q|S|FIN)/i.test(x))) { heads = t; break; }
  }
  if (!heads) return { heads: null, rows: [] };
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const cs = cellsOf(r);
    if (cs.length < heads.length - 1) continue;
    const first = cs[0];
    const btn = first && first.querySelector('button, [role=button], a');
    if (!btn) continue;
    const full = txt(btn) || txt(first);
    const pm = full.match(/^(.*?)\s*(Period\b.*)$/i);
    const name = pm ? pm[1].trim() : full;
    const sub = pm ? pm[2].trim() : '';
    const key = name + '|' + sub;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const off = heads.length - cs.length;
    const vals = {};
    cs.forEach((c, i) => {
      const h = heads[i + off];
      if (!h || i === 0) return;
      vals[h] = { text: txt(c), link: !!c.querySelector('a, [role=link]') };
    });
    out.push({ name, sub, vals });
  }
  return { heads, rows: out };
}

/* Runs inside a Progress Report page. Reads the header, category rows and assignment rows. */
export function readProgressReport() {
  const txt = n => (n ? (n.innerText || n.textContent || '') : '').replace(/\bBlank\b/g, '').replace(/\s+/g, ' ').trim();
  const cellsOf = r => Array.from(r.querySelectorAll(':scope > td, :scope > th, :scope > [role=cell], :scope > [role=gridcell]'));
  const main = document.querySelector('main') || document.body;
  const all = txt(main);
  let pctEl = null;
  for (const el of main.querySelectorAll('span, div, p, b, strong, td')) {
    if (el.children.length) continue;
    if (/^\d{1,3}(\.\d+)?\s*%$/.test(txt(el))) { pctEl = el; break; }
  }
  const pm = pctEl ? txt(pctEl).match(/([\d.]+)/) : null;
  const range = all.match(/(\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
  let teacher = '';
  const firstTable = main.querySelector('table, [role=table], [role=grid]');
  for (const a of main.querySelectorAll('a, [role=link]')) {
    if (firstTable && firstTable.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) break;
    const t = txt(a);
    if (t && !/calculation|grading|print|scale/i.test(t)) { teacher = t; break; }
  }
  const asg = [], cats = [];
  let cat = '';
  for (const r of main.querySelectorAll('tr, [role=row]')) {
    const cs = cellsOf(r);
    if (cs.length < 4) continue;
    const t = cs.map(txt);
    if (/^description$/i.test(t[1]) || t.includes('Description')) continue;
    const di = t.findIndex(x => /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(x));
    const pi = t.findIndex(x => /(\d|\*)\s*\/\s*\d/.test(x) && !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(x));
    const si = t.findIndex(x => /%$/.test(x));
    const flags = cs[0] ? (Array.from(cs[0].querySelectorAll('[aria-label],[title],img[alt]')).map(e => e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('alt')).join(' ') + ' ' + txt(cs[0])) : '';
    const name = t[1] || '';
    let e = null, p = null;
    if (pi >= 0) { const m = t[pi].match(/([\d.]+|\*)\s*\/\s*([\d.]+)/); if (m) { e = m[1] === '*' ? null : parseFloat(m[1]); p = parseFloat(m[2]); } }
    if (di < 0) {
      cat = name || 'Other';
      cats.push({ name: cat, weight: null, pct: si >= 0 ? parseFloat(t[si]) : null, e, p });
      continue;
    }
    const score = si >= 0 ? t[si] : '';
    asg.push({
      d: t[di], n: name, cat, g: score, pct: score && /\d/.test(score) ? parseFloat(score) : null,
      e, p, miss: /missing/i.test(flags + ' ' + t.join(' ')),
      nc: /no ?count|exempt|excused/i.test(flags), abs: /absent/i.test(flags)
    });
  }
  return { teacher, pct: pm ? parseFloat(pm[1]) : null, start: range ? range[1] : '', end: range ? range[2] : '', cats, asg };
}

/* Runs inside the Calculations dialog. Reads category weights. */
export function readWeights() {
  const txt = n => (n ? (n.innerText || n.textContent || '') : '').replace(/\s+/g, ' ').trim();
  const dlg = document.querySelector('[role=dialog], dialog');
  if (!dlg) return [];
  const out = [];
  for (const r of dlg.querySelectorAll('tr, [role=row]')) {
    const t = Array.from(r.querySelectorAll(':scope > td, :scope > [role=cell], :scope > [role=gridcell]')).map(txt);
    if (t.length >= 3 && t[0] && /^\d+(\.\d+)?$/.test(t[1])) out.push({ name: t[0], weight: parseFloat(t[1]) });
  }
  return out;
}

async function fillFirst(page, sels, value) {
  for (const s of sels) {
    const l = page.locator(s).first();
    if (await l.count()) { await l.fill(value); return true; }
  }
  return false;
}

export async function scrape(username, password, { step = () => {}, details = 'current' } = {}) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote']
  });
  const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/Chicago' });
  await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
  ctx.setDefaultTimeout(45000);
  const page = await ctx.newPage();
  try {
    step('Signing in to Webdesk');
    await page.goto(LAUNCHPAD, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /PISD Network Login/i }).click();
    await page.waitForURL(/adfs|dirsync\.pisd\.edu/i);
    await page.waitForLoadState('domcontentloaded');
    const okU = await fillFirst(page, ['#userNameInput', 'input[name=UserName]', 'input[placeholder*="FirstName" i]', 'input[type=email]'], username);
    const okP = await fillFirst(page, ['#passwordInput', 'input[name=Password]', 'input[type=password]'], password);
    if (!okU || !okP) throw new ScrapeError('Could not find the Plano sign-in boxes.');
    const sub = page.locator('#submitButton, span#submitButton, input[type=submit], button[type=submit]').first();
    await sub.click();
    const outcome = await Promise.race([
      page.waitForURL(/myapps\.classlink\.com/i, { timeout: 60000 }).then(() => 'ok'),
      page.waitForFunction(() => {
        const e = document.querySelector('#errorText, .error, #error');
        return e && e.textContent.trim().length > 0;
      }, null, { timeout: 60000 }).then(() => 'bad')
    ]).catch(() => 'timeout');
    if (outcome === 'bad') throw new AuthError('Wrong username or password.');
    if (outcome !== 'ok') throw new ScrapeError('Webdesk sign-in took too long or asked for something extra.');

    step('Opening Skyward');
    const search = page.getByRole('combobox', { name: /Search/i }).first();
    await search.waitFor();
    await search.fill('Skyward');
    const opt = page.getByRole('option', { name: /^\s*Skyward\s*$/i }).first();
    await opt.waitFor();
    const [sky] = await Promise.all([ctx.waitForEvent('page', { timeout: 60000 }), opt.click()]);
    await sky.waitForURL(/PlanoISDTXSky\/Home/i, { timeout: 90000 });
    await sky.waitForLoadState('domcontentloaded');

    step('Reading your grades');
    await sky.getByRole('link', { name: /Student Grades/i }).first().click();
    await sky.waitForURL(/Grading\/StudentSection/i);
    await sky.waitForFunction(() => /Period/i.test((document.querySelector('main') || document.body).innerText), null, { timeout: 60000 });
    await sky.waitForTimeout(800);
    const grid = await sky.evaluate(readGradesGrid);
    if (!grid.heads || !grid.rows.length) throw new ScrapeError('Could not read the Student Grades table.');

    const periods = grid.heads.filter(h => h && !/^(class|missing)/i.test(h));
    const classes = grid.rows.map((r, i) => {
      const pm = r.sub.match(/Period\s*(\S+)/i);
      const tail = r.sub.split('-').slice(1).join('-').trim();
      const missH = grid.heads.find(h => /^missing/i.test(h));
      return {
        id: 'c' + i + '-' + r.name.replace(/[^A-Z0-9]+/gi, '').slice(0, 24),
        name: r.name, period: pm ? pm[1] : '', time: tail, teacher: '',
        missing: missH && r.vals[missH] ? num(r.vals[missH].text) || 0 : 0,
        terms: periods.filter(p => r.vals[p] && r.vals[p].text).map(p => ({
          bucket: p, label: p, letter: r.vals[p].text, pct: num(r.vals[p].text), cats: [], asg: [], _link: r.vals[p].link
        }))
      };
    });

    const withGrades = periods.filter(p => isDetailPeriod(p) && classes.some(c => c.terms.some(t => t.label === p)));
    const want = details === 'all' ? withGrades : withGrades.slice(-1);
    const jobs = [];
    classes.forEach((c, ci) => c.terms.forEach(t => { if (want.includes(t.label) && t._link) jobs.push([ci, t]); }));
    let n = 0;
    for (const [ci, t] of jobs) {
      const c = classes[ci];
      n++;
      step('Reading assignments (' + n + ' of ' + jobs.length + ')');
      try {
        const row = sky.locator('main tr, main [role=row]').filter({ hasText: c.name }).filter({ has: sky.locator('a, [role=link]') }).first();
        const col = grid.heads.indexOf(t.label);
        const cells = row.locator(':scope > td, :scope > [role=cell], :scope > [role=gridcell]');
        const off = grid.heads.length - await cells.count();
        const link = cells.nth(col - off).locator('a, [role=link]').first();
        const [pr] = await Promise.all([ctx.waitForEvent('page', { timeout: 30000 }), link.click()]);
        await pr.waitForLoadState('domcontentloaded');
        await pr.waitForFunction(() => /Description/i.test((document.querySelector('main') || document.body).innerText), null, { timeout: 30000 });
        await pr.waitForTimeout(400);
        const rep = await pr.evaluate(readProgressReport);
        try {
          await pr.getByRole('button', { name: /Calculation/i }).first().click({ timeout: 8000 });
          await pr.locator('[role=dialog], dialog').first().waitFor({ timeout: 8000 });
          await pr.waitForTimeout(300);
          const w = await pr.evaluate(readWeights);
          rep.cats.forEach(k => { const m = w.find(x => x.name.toLowerCase() === k.name.toLowerCase()); if (m) k.weight = m.weight; });
        } catch (e) { /* weights are optional */ }
        await pr.close();
        if (rep.teacher && !c.teacher) c.teacher = rep.teacher;
        if (rep.pct != null) t.pct = rep.pct;
        t.start = rep.start; t.end = rep.end;
        t.cats = rep.cats.filter(k => rep.asg.some(a => a.cat === k.name));
        t.asg = rep.asg;
      } catch (e) {
        t.err = true;
      }
    }
    classes.forEach(c => c.terms.forEach(t => { delete t._link; }));
    step('Done');
    return { v: 1, at: new Date().toISOString(), source: 'skyward-qmlativ', periods, classes };
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}
