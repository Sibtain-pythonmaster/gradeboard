import { chromium } from 'playwright';
import { parseGrades, parseReport, parseWeights, parseAttendance, parseHistory, parseMessages, tableShape, parseTree, find, walk, clean } from './aria.js';

export class AuthError extends Error {}

/* Each step of the flow, and what a student sees if it fails there. */
export const STAGES = {
  start: 'Couldn’t start the grade reader',
  webdesk: 'Couldn’t open Webdesk',
  signin: 'Couldn’t sign in to Plano ISD',
  skyward: 'Couldn’t open Skyward',
  gradesPage: 'Couldn’t open the Student Grades page',
  grades: 'Couldn’t read your grades',
  details: 'Couldn’t read your assignments'
};
const REASONS = {
  timeout: 'the page took too long to load',
  network: 'the site couldn’t be reached',
  closed: 'the page closed unexpectedly',
  layout: 'the page looked different than expected',
  stuck: 'it took too long or asked for something extra',
  other: 'something unexpected happened'
};
/* message is safe to show; stage/step/reason/api are safe to log (no student data). */
export class ScrapeError extends Error {
  constructor(stage, reason, info = {}) {
    const s = STAGES[stage] ? stage : 'start', r = REASONS[reason] ? reason : 'other';
    super(STAGES[s] + ': ' + REASONS[r] + '. ' + (r === 'layout' ? 'If this keeps happening, Skyward or Webdesk may have changed.' : 'Try again in a minute.'));
    Object.assign(this, { stage: s, reason: r }, info);
  }
}
/* Sort an error into a reason without keeping its text: Playwright messages can quote
   selectors built from class names, and URLs can carry session ids. */
export function classify(e) {
  const m = String(e && e.message || '');
  if (e && e.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(m)) return 'timeout';
  if (/net::ERR_|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN/.test(m)) return 'network';
  if (/has been closed|Target closed|Browser closed/i.test(m)) return 'closed';
  return 'other';
}
/* Just the Playwright call that threw, e.g. "locator.click". */
export const apiOf = e => { const m = String(e && e.message || '').match(/^([a-z]+\.[a-z]+):/i); return m ? m[1] : 'other'; };

const LAUNCHPAD = process.env.GB_LAUNCHPAD || 'https://launchpad.classlink.com/pisd';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PARALLEL = Number(process.env.GB_PARALLEL || 3);
const ATTENDANCE = process.env.GB_ATTENDANCE !== '0';
const MESSAGES = process.env.GB_MESSAGES !== '0';
const HISTORY = process.env.GB_HISTORY !== '0';
const ATT_MS = 30000;
const num = s => { const m = String(s || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : null; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const isDetailPeriod = l => /^(NW|Q|T|PR)\d/i.test(l);

/* One Chromium stays running between sign-ins, so each refresh skips the browser start-up. */
let browserP = null;
export function getBrowser() {
  if (!browserP) {
    browserP = chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH || undefined,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote', '--disable-extensions', '--mute-audio']
    }).then(b => { b.on('disconnected', () => { browserP = null; }); return b; })
      .catch(e => { browserP = null; throw e; });
  }
  return browserP;
}

async function fillFirst(page, sels, value) {
  for (const s of sels) {
    const l = page.locator(s).first();
    if (await l.count()) { await l.fill(value); return true; }
  }
  return false;
}

/* Accessibility snapshot of the page's <main>, or <body> if it has none. Short timeout so a
   missing element can't stall a job for the 45 s default. */
async function snapOf(p, timeout = 3000) {
  const main = p.locator('main').first();
  const target = await main.count().catch(() => 0) ? main : p.locator('body');
  return target.ariaSnapshot({ timeout }).catch(() => '');
}

const DIAG_ROLES = ['main', 'table', 'grid', 'row', 'cell', 'gridcell', 'columnheader', 'link', 'button', 'textbox', 'combobox', 'option', 'dialog', 'heading'];
/* Safe diagnostics only: role counts, column-header labels, frame count. No names or grades. */
export function summary(text) {
  const t = parseTree(text);
  const roles = {};
  walk(t, n => { if (DIAG_ROLES.includes(n.role)) roles[n.role] = (roles[n.role] || 0) + 1; });
  return { roles, columnheaders: find(t, n => n.role === 'columnheader').map(n => clean(n.name).slice(0, 40)).filter(Boolean).slice(0, 14) };
}
async function diagOf(p) {
  if (!p || p.isClosed()) return null;
  return { ...summary(await snapOf(p)), frames: p.frames().length };
}

export async function scrape(username, password, { step = () => {}, partial = () => {}, details = 'current', history = false } = {}) {
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 100) / 10;
  /* stage = which STAGES entry a failure belongs to; at = the exact sub-step, for the log. */
  let stage = 'start', at = 'launching the browser';
  const go = (s, a) => { stage = s; at = a; };
  const say = (label, pct) => step(label, pct);
  let ctx = null, page = null, sky = null;
  try {
    say('Starting up', 3);
    const browser = await getBrowser();
    go('start', 'opening a browser context');
    ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/Chicago' });
    await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
    ctx.setDefaultTimeout(45000);
    page = await ctx.newPage();

    say('Opening Webdesk', 6);
    go('webdesk', 'loading the Webdesk launchpad');
    await page.goto(LAUNCHPAD, { waitUntil: 'load' });
    /* ClassLink's button has no action of its own: a script hooks it up after the page loads.
       On a slow server a click that lands before that does nothing, so let the scripts settle,
       then click again while the page still hasn't left the launchpad. */
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    go('webdesk', 'clicking PISD Network Login');
    const login = page.getByRole('button', { name: /PISD Network Login/i });
    await login.waitFor();
    const PLANO = /adfs|dirsync\.pisd\.edu/i;
    const onLaunchpad = () => { try { return new URL(page.url()).host === new URL(LAUNCHPAD).host; } catch { return false; } };
    let reached = false;
    for (let i = 0; i < 4 && !reached; i++) {
      go('webdesk', i ? 'clicking PISD Network Login again' : 'clicking PISD Network Login');
      if (onLaunchpad()) await login.click({ timeout: 10000 }).catch(() => {});
      go('webdesk', 'waiting for the Plano sign-in page');
      reached = await page.waitForURL(PLANO, { timeout: [6000, 8000, 10000, 25000][i] }).then(() => true, () => false);
    }
    if (!reached) await page.waitForURL(PLANO, { timeout: 1 });

    say('Signing in to Plano ISD', 14);
    go('signin', 'waiting for the sign-in boxes');
    await page.locator('#userNameInput, input[name=UserName], input[type=password]').first().waitFor();
    go('signin', 'filling the sign-in boxes');
    const okU = await fillFirst(page, ['#userNameInput', 'input[name=UserName]', 'input[placeholder*="FirstName" i]', 'input[type=email]'], username);
    const okP = await fillFirst(page, ['#passwordInput', 'input[name=Password]', 'input[type=password]'], password);
    if (!okU || !okP) throw new ScrapeError('signin', 'layout');
    go('signin', 'clicking Sign in');
    await page.locator('#submitButton, input[type=submit], button[type=submit]').first().click();
    say('Checking your password', 24);
    go('signin', 'waiting for Webdesk after sign-in');
    const outcome = await Promise.race([
      page.waitForURL(/myapps\.classlink\.com/i, { timeout: 60000 }).then(() => 'ok'),
      page.waitForFunction(() => {
        const e = document.querySelector('#errorText, .error, #error');
        return e && e.textContent.trim().length > 0;
      }, null, { timeout: 60000 }).then(() => 'bad')
    ]).catch(() => 'timeout');
    if (outcome === 'bad') throw new AuthError('Wrong username or password.');
    if (outcome !== 'ok') throw new ScrapeError('signin', 'stuck');

    say('Opening Skyward', 36);
    go('skyward', 'finding the app search box');
    const search = page.getByRole('combobox', { name: /Search/i }).first();
    await search.waitFor();
    await search.fill('Skyward');
    go('skyward', 'finding Skyward in the app list');
    const opt = page.getByRole('option', { name: /^\s*Skyward\s*$/i }).first();
    await opt.waitFor();
    go('skyward', 'waiting for the Skyward tab to open');
    const popup = ctx.waitForEvent('page', { timeout: 60000 });
    await opt.click();
    sky = await popup;
    go('skyward', 'waiting for the Skyward home page');
    await sky.waitForURL(/PlanoISDTXSky\/Home/i, { timeout: 90000 });
    const homeUrl = sky.url();

    say('Opening Student Grades', 50);
    go('gradesPage', 'clicking Student Grades');
    await sky.getByRole('link', { name: /Student Grades/i }).first().click();
    go('gradesPage', 'waiting for the Student Grades page');
    await sky.waitForURL(/Grading\/StudentSection/i);

    say('Reading your grades', 58);
    go('grades', 'reading the grade table');
    let grid = null, gridSnap = '';
    for (let i = 0; i < 40; i++) {
      gridSnap = await snapOf(sky);
      grid = parseGrades(gridSnap);
      if (grid.heads && grid.rows.length) break;
      await sky.waitForTimeout(750);
    }
    if (!grid.heads || !grid.rows.length) {
      at = grid.heads ? 'grade table has headers but no class rows' : 'no grade table headers found';
      throw new ScrapeError('grades', 'layout');
    }

    go('grades', 'building the class list');
    const periods = grid.heads.filter(h => h && !/^(class|missing)$/i.test(h));
    const classes = grid.rows.map((r, i) => {
      const pm = r.sub.match(/Period\s*(\S+)/i);
      return {
        id: 'c' + i + '-' + r.name.replace(/[^A-Z0-9]+/gi, '').slice(0, 24),
        name: r.name, period: pm ? pm[1] : '', time: r.sub.split('-').slice(1).join('-').trim(), teacher: '',
        missing: r.vals.Missing ? num(r.vals.Missing.text) || 0 : 0,
        terms: periods.filter(p => r.vals[p] && r.vals[p].text).map(p => ({
          bucket: p, label: p, letter: r.vals[p].text, pct: num(r.vals[p].text), cats: [], asg: [],
          _link: r.vals[p].link, _btn: r.vals[p].button, _idx: r.vals[p].idx, _row: r
        }))
      };
    });
    const strip = (ex = {}) => ({ v: 1, at: new Date().toISOString(), source: 'skyward-qmlativ', periods,
      classes: classes.map(c => ({ ...c, terms: c.terms.map(({ _link, _btn, _idx, _row, ...t }) => t) })),
      ...(ex.att ? { att: ex.att } : {}), ...(ex.msgs ? { msgs: ex.msgs } : {}), ...(ex.hist ? { hist: ex.hist } : {}) });
    partial(strip());
    say('Got your grades', 66);

    go('details', 'choosing which progress reports to open');
    const withGrades = periods.filter(p => isDetailPeriod(p) && classes.some(c => c.terms.some(t => t.label === p)));
    const want = details === 'all' ? withGrades : withGrades.slice(-1);
    const jobs = [];
    classes.forEach(c => c.terms.forEach(t => { if (want.includes(t.label) && (t._link || t._btn)) jobs.push([c, t]); }));
    if (!jobs.length && want.length) {
      /* Nothing clickable in the period we wanted: log what its cells hold (counts only). */
      const cnt = p => { const ts = classes.flatMap(c => c.terms.filter(t => t.label === p)); return { cells: ts.length, links: ts.filter(t => t._link).length, buttons: ts.filter(t => t._btn).length }; };
      console.log('reports none ' + JSON.stringify({ want, cols: Object.fromEntries(periods.map(p => [p, cnt(p)]).filter(([, v]) => v.cells)), shape: tableShape(gridSnap, false) }));
    }

    const TOTAL = jobs.length;
    let done = 0, failed = 0, lock = Promise.resolve(), repMs = 0;
    const hows = {};
    /* A new tab is matched to the click that opened it by waiting for the context's next
       page, so only one tab may open at a time. */
    const locked = async fn => {
      let release;
      const prev = lock;
      lock = new Promise(r => { release = r; });
      await prev;
      try { return await fn(); } finally { release(); }
    };
    /* The clickable thing in a class's grade cell. Skyward may draw a row twice (a frozen copy
       with only the class button, and the full row), so take the copy whose cell has one. */
    const target = async t => {
      const r = t._row;
      const rows = sky.getByRole('row').filter({ has: sky.getByRole('button', { name: new RegExp('^\\s*' + esc(r.name) + '\\s*' + esc(r.sub)) }) });
      await rows.first().waitFor({ timeout: 15000 }).catch(() => {});
      const n = await rows.count();
      for (let i = 0; i < n; i++) {
        const el = rows.nth(i).getByRole('cell').nth(t._idx).getByRole(t._link ? 'link' : 'button').first();
        if (await el.count()) return el;
      }
      return null;
    };
    /* If the first grade button leads nowhere, the rest won't either: don't wait on each one. */
    let buttonsDead = false;
    const REPORT = /progress report|grade bucket|breakdown|details|assignments|view/i;
    const SAFE_LABEL = /^(close|ok|cancel|print|back|view|details|grade details|progress report|grade bucket breakdown|comments?|assignments?|calculations?)$/i;
    const layoutErr = (how, more = {}) => Object.assign(new Error('layout'), { layout: true, how, ...more });
    const closeDlg = async () => {
      await sky.keyboard.press('Escape').catch(() => {});
      const d = sky.getByRole('dialog').last();
      if (await d.isVisible().catch(() => false)) await d.getByRole('button', { name: /^(close|ok|cancel|×|x)$/i }).first().click({ timeout: 3000 }).catch(() => {});
    };
    /* Plano's own weights, used when the Calculations dialog can't be read. */
    const applyWeights = (rep, w) => rep.cats.forEach(k => { const m = w.find(x => x.name.toLowerCase() === k.name.toLowerCase()); if (m) k.weight = m.weight; });
    const planoWeights = rep => {
      if (rep.cats.length && rep.cats.every(k => k.weight == null && /^(major|minor)\b/i.test(k.name))) rep.cats.forEach(k => { k.weight = /^major/i.test(k.name) ? 60 : 40; });
    };
    /* Skyward can show a posted grade's report right on the grades page: the same header and
       Description / Due Date / Score tables appear beside the grid, with no tab or pop-up.
       Read only the biggest box around them that doesn't also hold the grade grid. */
    /* One pass inside the page (role lookups over the whole grid are slow on a small CPU):
       find the last visible "Description" header cell, climb while the parent doesn't also hold
       the grid's period headers, and mark that box. Reads structure only, never text out. */
    const PANEL = '[data-gb-panel]';
    const markPanel = () => sky.evaluate(() => {
      document.querySelectorAll('[data-gb-panel]').forEach(e => e.removeAttribute('data-gb-panel'));
      const CELLS = 'th, td, [role=columnheader], [role=cell], [role=gridcell]';
      const GRID = /^\s*(NW1|NW2|SE1|S1|NW3|NW4|SE2|S2|FIN|Missing Assignments)\s*$/i;
      const heads = [...document.querySelectorAll(CELLS)].filter(c => /^\s*Description\s*$/i.test(c.textContent || '') && c.getClientRects().length);
      const head = heads[heads.length - 1];
      if (!head) return false;
      const hasGrid = el => [...el.querySelectorAll(CELLS)].some(c => GRID.test(c.textContent || ''));
      let box = null;
      for (let el = head.parentElement; el && el !== document.body && el !== document.documentElement && !hasGrid(el); el = el.parentElement) box = el;
      if (box) box.setAttribute('data-gb-panel', '');
      return !!box;
    }).catch(() => false);
    const panelBox = async () => (await markPanel()) ? sky.locator(PANEL).first() : null;
    const panelSnap = async () => { const b = await panelBox(); return b ? await b.ariaSnapshot({ timeout: 5000 }).catch(() => '') : ''; };
    /* Wait until the box shows something new and stops changing (it may load in steps). */
    const readPanel = async before => {
      let last = null, same = 0, snap = '';
      for (let i = 0; i < 30; i++) {
        snap = await panelSnap();
        if (snap && snap !== before) {
          same = snap === last ? same + 1 : 0;
          last = snap;
          const r = parseReport(snap);
          if (same >= 1 && (r.asg.length || r.cats.length || same >= 4)) return { rep: r, snap };
        }
        await sky.waitForTimeout(500);
      }
      return { rep: null, snap };
    };
    const closePanel = async () => {
      const box = await panelBox();
      if (!box) return;
      const CLOSE = { name: /^\s*(close|×|x|back)\s*$/i };
      const x = box.getByRole('button', CLOSE).or(box.getByRole('link', CLOSE)).first();
      if (await x.count().catch(() => 0)) await x.click({ timeout: 3000 }).catch(() => {});
      else await sky.keyboard.press('Escape').catch(() => {});
    };
    /* Open one progress report. A grade link opens it in a new tab. A grade button (Skyward
       shows posted grades that way) may open a tab, move this tab, open a pop-up that holds the
       assignments or links to the report, or show the report on the grades page itself.
       Returns { page } or { rep } (read in place). */
    const openReport = t => locked(async () => {
      if (!t._link && buttonsDead) throw layoutErr('skipped after the first button failed');
      const el = await target(t);
      if (!el) throw layoutErr('no clickable grade');
      let opened = null;
      const onPage = p => { if (!opened) opened = p; };
      ctx.on('page', onPage);
      try {
        const before = sky.url();
        const dialogs0 = t._link ? 0 : await sky.getByRole('dialog').count().catch(() => 0);
        const panel0 = t._link ? '' : await panelSnap();
        const settle = async n => {
          for (let i = 0; i < n && !opened; i++) {
            if (sky.url() !== before) return 'nav';
            if (!t._link) {
              if (await sky.getByRole('dialog').count().catch(() => 0) > dialogs0) return 'dialog';
              if (i % 2) { const p = await panelSnap(); if (p && p !== panel0) return 'inline'; }
            }
            await sky.waitForTimeout(500);
          }
          return opened ? 'tab' : sky.url() !== before ? 'nav' : 'nothing';
        };
        const sameTab = async () => {
          const url = sky.url();
          await sky.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
          const p = await ctx.newPage();
          await p.goto(url, { waitUntil: 'domcontentloaded' });
          return { page: p, how: 'same tab' };
        };
        await el.click({ timeout: 10000 });
        let got = await settle(t._link ? 60 : 24);
        if (got === 'tab') return { page: opened, how: 'tab' };
        if (got === 'nav') return await sameTab();
        if (got === 'inline') {
          const { rep, snap } = await readPanel(panel0);
          if (rep) {
            const box = await panelBox();
            const calc = box && box.getByRole('button', { name: /Calculation/i }).first();
            if (calc && await calc.count().catch(() => 0)) {
              try {
                await calc.click({ timeout: 5000 });
                const dlg = sky.getByRole('dialog').last();
                await dlg.getByRole('row').nth(1).waitFor({ timeout: 6000 });
                applyWeights(rep, parseWeights(await dlg.ariaSnapshot()));
              } catch (e) { /* weights are optional */ }
              await closeDlg();
            }
            await closePanel();
            return { rep, how: 'on the page' };
          }
          throw layoutErr('report on the page not readable', { dlg: { ...summary(snap), shape: tableShape(snap, false) } });
        }
        if (got === 'dialog') {
          const dlg = sky.getByRole('dialog').last();
          const snap = await dlg.ariaSnapshot({ timeout: 5000 }).catch(() => '');
          const rep = parseReport(snap);
          if (rep.asg.length) { await closeDlg(); return { rep, how: 'pop-up' }; }
          const next = dlg.getByRole('link', { name: REPORT }).or(dlg.getByRole('button', { name: REPORT })).first();
          if (await next.count()) {
            await next.click({ timeout: 10000 });
            got = await settle(40);
            if (got === 'tab') { await closeDlg(); return { page: opened, how: 'pop-up → tab' }; }
            if (got === 'nav') return await sameTab();
          }
          const tree = parseTree(snap), labels = [];
          walk(tree, n => { if (/^(button|link|heading|tab)$/.test(n.role) && SAFE_LABEL.test(clean(n.name))) labels.push(n.role + ':' + clean(n.name)); });
          await closeDlg();
          buttonsDead = true;
          throw layoutErr('pop-up without a report', { dlg: { ...summary(snap), labels: labels.slice(0, 12) } });
        }
        if (t._link) throw Object.assign(new Error('Timeout waiting for the report tab'), { name: 'TimeoutError' });
        buttonsDead = true;
        throw layoutErr('nothing happened');
      } finally {
        ctx.off('page', onPage);
      }
    });
    const work = async () => {
      for (;;) {
        const job = jobs.shift();
        if (!job) return;
        const [c, t] = job;
        let pr = null, rat = 'opening the progress report tab', how = '';
        try {
          if (!t._link && buttonsDead) throw layoutErr('skipped after the first button failed');
          const got = await openReport(t);
          how = got.how;
          hows[how] = (hows[how] || 0) + 1;
          pr = got.page || null;
          let rep = got.rep || null;
          if (!rep) {
            rat = 'waiting for the progress report table';
            await pr.getByText(/Description/).first().waitFor({ timeout: 30000 });
            rat = 'reading the progress report';
            rep = parseReport(await snapOf(pr, 10000));
          }
          if (pr) try {
            await pr.getByRole('button', { name: /Calculation/i }).first().click({ timeout: 8000 });
            const dlg = pr.getByRole('dialog').first();
            await dlg.getByRole('row').nth(1).waitFor({ timeout: 8000 });
            applyWeights(rep, parseWeights(await dlg.ariaSnapshot()));
          } catch (e) { /* weights are optional */ }
          planoWeights(rep);
          if (rep.teacher && !c.teacher) c.teacher = rep.teacher;
          if (rep.pct != null) t.pct = rep.pct;
          t.start = rep.start; t.end = rep.end;
          t.cats = rep.cats.filter(k => rep.asg.some(a => a.cat === k.name));
          t.asg = rep.asg;
        } catch (e) {
          t.err = true;
          failed++;
          const skipped = e && e.how === 'skipped after the first button failed';
          /* Never log e.message here: it can quote the row selector, which contains the class name. */
          if (!skipped) {
            const info = { step: rat, reason: e && e.layout ? 'layout' : classify(e), api: apiOf(e), cell: t._link ? 'link' : 'button', how: (e && e.how) || how || null };
            if (e && e.dlg) info.dlg = e.dlg;
            if (failed === 1) info.diag = await diagOf(pr || sky);
            console.error('report failed ' + JSON.stringify(info));
          }
        } finally {
          if (pr) await pr.close().catch(() => {});
          done++;
          say('Reading assignments (' + done + ' of ' + TOTAL + ')', 66 + Math.round(done / Math.max(1, TOTAL) * 32));
        }
      }
    };
    /* Attendance, messages and past years are extras: they run one after another beside the
       progress reports, never fail the refresh, and each gives up after ATT_MS of its own work
       (time spent queued behind grade clicks doesn't count). */
    const extra = async (name, links, parse, has, fail) => {
      const ta = Date.now();
      let ap = null, astep = 'opening Skyward home in a new tab', timer = null, queued = 0, since = 0;
      const inLine = fn => { since = Date.now(); return locked(() => { queued += Date.now() - since; since = 0; return fn(); }); };
      const busy = () => Date.now() - ta - queued - (since ? Date.now() - since : 0);
      const run = (async () => {
        ap = await inLine(() => ctx.newPage());
        await ap.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
        astep = 'finding the ' + name + ' link';
        let link = null;
        for (let i = 0; i < 20 && !link; i++) {
          for (const re of links) { const l = ap.getByRole('link', { name: re }).first(); if (await l.count()) { link = l; break; } }
          if (!link) await ap.waitForTimeout(500);
        }
        if (!link) throw Object.assign(new Error('layout'), { layout: true });
        astep = 'opening ' + name;
        const tab = await inLine(async () => {
          const pop = ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null);
          await link.click({ timeout: 5000 });
          return pop;
        });
        if (tab) { await ap.close().catch(() => {}); ap = tab; }
        astep = 'reading ' + name;
        let out = null;
        for (let i = 0; i < 16; i++) {
          await ap.waitForTimeout(750);
          out = parse(await snapOf(ap, 4000));
          if (has(out) || out.empty) break;
        }
        if (!has(out) && !out.empty) throw Object.assign(new Error('layout'), { layout: true });
        return out;
      })();
      run.catch(() => {});
      const cap = new Promise((_, no) => { timer = setInterval(() => { if (busy() > ATT_MS) no(Object.assign(new Error('Timeout ' + ATT_MS + 'ms exceeded'), { name: 'TimeoutError' })); }, 250); });
      try {
        const out = await Promise.race([run, cap]);
        console.log(name + ' ok ' + JSON.stringify({ rows: has(out), secs: Math.round((Date.now() - ta) / 100) / 10 }));
        return out;
      } catch (e) {
        /* Same rule as report failures: never log e.message. */
        const info = { step: astep, reason: e && e.layout ? 'layout' : classify(e), api: apiOf(e) };
        info.diag = await diagOf(ap).catch(() => null);
        if (ap && !ap.isClosed() && info.reason === 'layout') info.shape = await snapOf(ap, 4000).then(tableShape).catch(() => null);
        console.error(name + ' skipped ' + JSON.stringify(info));
        return fail;
      } finally {
        clearInterval(timer);
        if (ap) await ap.close().catch(() => {});
      }
    };
    const extrasP = (async () => {
      const ex = {};
      if (!homeUrl) return ex;
      if (ATTENDANCE) ex.att = await extra('attendance', [/attendance/i], parseAttendance, x => x.rows.length, { err: true, heads: null, rows: [] });
      if (MESSAGES) ex.msgs = await extra('messages', [/^\s*(my )?(messages?|message center|inbox)\s*$/i, /message/i], parseMessages, x => x.rows.length, { err: true, heads: null, rows: [] });
      if (HISTORY && history) ex.hist = await extra('history', [/academic history|course history|grade history|historical grades|transcript/i], parseHistory, x => x.years.reduce((n, y) => n + y.rows.length, 0), { err: true, years: [] });
      return ex;
    })();
    if (jobs.length) {
      go('details', 'reading progress reports');
      say('Reading assignments (0 of ' + jobs.length + ')', 66);
      const r0 = Date.now();
      await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, work));
      repMs = Date.now() - r0;
    }
    const ex = await extrasP;
    say('Done', 100);
    console.log('scrape ok ' + JSON.stringify({ secs: secs(), reports: (TOTAL - failed) + '/' + TOTAL, how: hows, readSecs: Math.round(repMs / 100) / 10 }));
    return strip(ex);
  } catch (e) {
    if (e instanceof AuthError) { console.log('scrape stopped: wrong username or password (' + secs() + 's)'); throw e; }
    const err = e instanceof ScrapeError ? e : new ScrapeError(stage, classify(e));
    const info = { stage: err.stage, step: at, reason: err.reason, api: e instanceof ScrapeError ? null : apiOf(e), secs: secs() };
    info.diag = await diagOf(sky && !sky.isClosed() ? sky : page).catch(() => null);
    console.error('scrape failed ' + JSON.stringify(info));
    throw err;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
}
