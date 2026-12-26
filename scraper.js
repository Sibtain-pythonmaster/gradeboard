import { chromium } from 'playwright';
import { parseGrades, parseReport, parseWeights, parseAttendance, parseHistory, parseMessages, tableShape, parseTree, find, walk, clean } from './aria.js';
import { httpSignIn, FastError } from './fast.js';
import { startTrace } from './trace.js';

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
const ATT_MS = 45000;
const CANVAS_ON = process.env.GB_CANVAS !== '0';
/* Plano ISD's Canvas. Its sign-in goes to the same PISD ClassLink page, so a refresh that has
   just signed in there opens Canvas without another login. */
const CANVAS = (process.env.GB_CANVAS_URL || (process.env.GB_LAUNCHPAD ? new URL('/canvas', LAUNCHPAD).href : 'https://planoisd.instructure.com')).replace(/\/+$/, '');
/* Runs inside the signed-in Canvas tab: Canvas's own JSON API with the session cookie, so there
   is no page layout to read. Keeps only the fields Gradeboard shows. */
const CANVAS_READ = async base => {
  const get = async u => {
    const r = await fetch(u, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!r.ok) throw Object.assign(new Error('http'), { status: r.status });
    const next = (/<([^>]+)>;\s*rel="next"/.exec(r.headers.get('Link') || '') || [])[1] || null;
    return { j: JSON.parse((await r.text()).replace(/^while\(1\);/, '')), next };
  };
  const all = async (p, pages) => {
    let out = [], u = base + p;
    for (let i = 0; i < pages && u; i++) { const { j, next } = await get(u); out = out.concat(Array.isArray(j) ? j : []); u = next; }
    return out;
  };
  let courses;
  try { courses = await all('/api/v1/courses?enrollment_state=active&include[]=total_scores&per_page=50', 2); } catch (e) { return { status: e.status || 'fetch' }; }
  const stu = c => (c.enrollments || []).find(e => /student/i.test(e.type || e.role || ''));
  const list = courses.filter(c => c && c.id && c.name && !c.access_restricted_by_date && stu(c)).slice(0, 20);
  const asg = await Promise.all(list.map(c => all('/api/v1/courses/' + c.id + '/assignments?include[]=submission&order_by=due_at&per_page=100', 3).catch(() => null)));
  const n = v => typeof v === 'number' && isFinite(v) ? v : null;
  return {
    courses: list.map((c, i) => { const e = stu(c) || {}; return { id: String(c.id), name: String(c.name), code: String(c.course_code || ''), score: n(e.computed_current_score), grade: e.computed_current_grade ? String(e.computed_current_grade) : null, err: !asg[i] }; }),
    items: asg.flatMap((a, i) => (a || []).filter(x => x && x.id).map(x => {
      const s = x.submission || {}, graded = s.workflow_state === 'graded' && s.score != null;
      return { id: String(x.id), cid: String(list[i].id), title: String(x.name || ''), due: x.due_at || null, pts: n(x.points_possible), score: n(s.score), graded,
        done: graded || !!s.submitted_at || s.workflow_state === 'submitted', missing: !!s.missing, late: !!s.late, excused: !!s.excused, url: typeof x.html_url === 'string' ? x.html_url : null };
    }))
  };
};
/* Skyward's own sign-in page. Its "Sign In with ClassLink" button leads to the same PISD
   launchpad, but after Plano's sign-in ClassLink returns straight to Skyward (no app list, no
   search box, no new tab). GB_VIA_SKYWARD=0 goes back to starting at the launchpad. */
const SKY_SIGNIN = process.env.GB_SKY_SIGNIN || (process.env.GB_LAUNCHPAD ? new URL('/PlanoISDTXSkySTS/Session/Signin', LAUNCHPAD).href : 'https://skyward.iscorp.com/PlanoISDTXSkySTS/Session/Signin');
const VIA_SKYWARD = process.env.GB_VIA_SKYWARD !== '0';
/* The fast route: sign in with plain requests (fast.js) and let the browser open Skyward already
   signed in. If a page on the way isn't what it expects, the browser route below takes over with
   the same cookies; after three such failures in a row it rests for half an hour. GB_HTTP=0 turns
   it off. */
const HTTP_ON = process.env.GB_HTTP !== '0' && VIA_SKYWARD;
const SKY_SSO = process.env.GB_SKY_SSO || new URL('../SSOAuthentication/CreateSAMLLoginRequest?authenticationmethodid=4', SKY_SIGNIN).href;
const HTTP_HOSTS = process.env.GB_LAUNCHPAD ? new RegExp('^' + new URL(LAUNCHPAD).host.replace(/[.]/g, '\\.') + '$', 'i') : /^((.+\.)?classlink\.(com|io)|(.+\.)?pisd\.edu|skyward\.iscorp\.com)$/i;
let httpFails = 0, httpRest = 0;
/* Shape-only log of the pages behind a refresh (trace.js). On by itself until the end of 12/26/2026 (UTC)
   while the Skyward pages are being mapped; after that only with GB_TRACE=1. */
const TRACE = process.env.GB_TRACE === '1' || (process.env.GB_TRACE !== '0' && Date.now() < Date.UTC(2026, 11, 27));
const SKYHOME = /PlanoISDTXSky\/Home/i;
const EXTRA_LINKS = {
  attendance: [/attendance/i],
  messages: [/^\s*(my )?(messages?|message center|inbox)\s*$/i, /message/i],
  history: [/academic history|course history|grade history|historical grades|transcript/i]
};
/* Analytics and trackers never load: the sign-in pages wait less and the small CPU works less.
   Done by the browser itself (no per-request round trip to Node). */
const NO_HOSTS = ['google-analytics.com', 'googletagmanager.com', 'doubleclick.net', 'newrelic.com', 'nr-data.net', 'hotjar.com', 'clarity.ms', 'fullstory.com', 'mixpanel.com', 'segment.io', 'segment.com', 'pendo.io', 'heapanalytics.com']
  .flatMap(h => ['MAP ' + h + ' ~NOTFOUND', 'MAP *.' + h + ' ~NOTFOUND']).join(', ');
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
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote', '--disable-extensions', '--mute-audio', '--blink-settings=imagesEnabled=false', '--host-resolver-rules=' + NO_HOSTS]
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

/* A click that can't hang. Playwright waits for the page to draw two still frames first, and a
   starved CPU may draw none for a long time; after 8 s press the element directly instead. */
const press = el => el.click({ timeout: 8000, noWaitAfter: true }).catch(() => el.evaluate(e => e.click(), null, { timeout: 15000 }));

export async function scrape(username, password, { step = () => {}, partial = () => {}, signedIn = () => {}, details = 'current', history = false, canvas = true } = {}) {
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 100) / 10;
  /* stage = which STAGES entry a failure belongs to; at = the exact sub-step, for the log. */
  let stage = 'start', at = 'launching the browser';
  /* Seconds spent in each stage, for the log line (numbers only). */
  const times = {};
  let stageT = Date.now();
  const go = (s, a) => { if (s !== stage) { times[stage] = Math.round(((times[stage] || 0) + (Date.now() - stageT) / 1000) * 10) / 10; stageT = Date.now(); } stage = s; at = a; if (trace) trace.phase(s + ': ' + a); };
  const say = (label, pct) => step(label, pct);
  let ctx = null, page = null, sky = null, trace = null;
  try {
    say('Starting up', 3);
    const browser = await getBrowser();
    go('start', 'opening a browser context');
    ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/Chicago' });
    ctx.setDefaultTimeout(45000);
    if (TRACE) trace = startTrace(ctx, username);
    page = await ctx.newPage();

    say('Opening Webdesk', 6);
    const L = new URL(LAUNCHPAD);
    const isLaunchpad = u => { try { const x = new URL(String(u)); return x.host === L.host && x.pathname.toLowerCase().startsWith(L.pathname.toLowerCase()); } catch { return false; } };
    /* Some sign-in buttons only work once a script hooks them up, a moment after load. Click,
       and if no page load starts within 1.5 s, click again; once one starts, wait for the
       address to match. No blind waits, and no second click on a button that worked. */
    const clickThrough = async (btn, matches, total, pg = page) => {
      const end = Date.now() + total;
      while (Date.now() < end && !matches(pg.url())) {
        const nav = pg.waitForRequest(r => r.isNavigationRequest() && r.frame() === pg.mainFrame(), { timeout: 1500 }).then(() => true, () => false);
        await btn.click({ timeout: 5000 }).catch(() => {});
        if (await nav) return pg.waitForURL(matches, { timeout: Math.max(1000, end - Date.now()) }).then(() => true, () => false);
      }
      return matches(pg.url());
    };
    const PLANO = /adfs|dirsync\.pisd\.edu/i;
    const PASSED = u => SKYHOME.test(String(u)) || /myapps\.classlink\.com/i.test(String(u));
    let viaSky = false, accepted = false, landed = null, route = 'launchpad';
    if (HTTP_ON && Date.now() > httpRest) {
      go('signin', 'signing in without the browser');
      say('Signing in to Plano ISD', 14);
      try {
        const home = await httpSignIn(ctx.request, { username, password, start: SKY_SSO, hosts: HTTP_HOSTS,
          plano: u => { try { const x = new URL(u); return PLANO.test(x.host + x.pathname); } catch { return false; } }, done: u => SKYHOME.test(u),
          onAccepted: () => { accepted = true; signedIn(); say('Opening Skyward', 30); } });
        if (!accepted) { accepted = true; signedIn(); }
        go('skyward', 'opening Skyward signed in');
        await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (SKYHOME.test(page.url())) { landed = 'sky'; route = 'http'; httpFails = 0; }
        else throw new FastError('stuck', { step: 'Skyward home in the browser', sent: true, accepted: true });
      } catch (e) {
        const f = e instanceof FastError ? e : new FastError(classify(e), { step: at, sent: true, accepted });
        if (f.reason === 'refused') throw new AuthError('Wrong username or password.');
        if (++httpFails >= 3) { httpRest = Date.now() + 18e5; httpFails = 0; }
        console.log('http sign-in skipped ' + JSON.stringify({ reason: f.reason, step: f.step, page: f.page, status: f.status, forms: f.forms, scripts: f.scripts, accepted, secs: secs() }));
        /* The password went out and Plano didn't say yes or no: sending it again could count as a
           second wrong try on the PISD account, so stop here. */
        if (f.sent && !accepted) throw new ScrapeError('signin', /^(timeout|network)$/.test(f.reason) ? f.reason : 'stuck');
        if (!accepted) await ctx.clearCookies().catch(() => {});
      }
    }
    if (!landed) {
    if (VIA_SKYWARD) {
      go('webdesk', 'opening Skyward’s sign-in page');
      try {
        await page.goto(SKY_SIGNIN, { waitUntil: 'load', timeout: 20000 });
        const cl = page.getByRole('button', { name: /Sign In with ClassLink/i });
        await cl.waitFor({ timeout: 8000 });
        viaSky = await clickThrough(cl, u => isLaunchpad(u) || PASSED(u), 15000);
        if (viaSky) route = 'skyward';
        if (PASSED(page.url())) landed = SKYHOME.test(page.url()) ? 'sky' : 'ok';
      } catch (e) { /* fall back to the launchpad */ }
      if (!viaSky) console.log('skyward route skipped ' + JSON.stringify({ step: at }));
    }
    }
    if (!landed) {
    go('webdesk', 'loading the Webdesk launchpad');
    if (!viaSky) await page.goto(LAUNCHPAD, { waitUntil: 'load' });
    else await page.waitForLoadState('load').catch(() => {});
    /* ClassLink's button has no action of its own: a script hooks it up after the page loads,
       so clickThrough keeps clicking until a click starts a page load. */
    go('webdesk', 'clicking PISD Network Login');
    const login = page.getByRole('button', { name: /PISD Network Login/i });
    await login.waitFor();
    /* Already signed in at Plano (the fast route got that far): it passes straight through. */
    const reached = await clickThrough(login, accepted ? PASSED : u => PLANO.test(String(u)), 45000);
    go('webdesk', 'waiting for the Plano sign-in page');
    if (!reached) await page.waitForURL(accepted ? PASSED : PLANO, { timeout: 1 });
    if (accepted) landed = SKYHOME.test(page.url()) ? 'sky' : 'ok';
    }
    if (!landed) {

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
      page.waitForURL(SKYHOME, { timeout: 60000 }).then(() => 'sky'),
      page.waitForFunction(() => {
        /* Only Plano's sign-in page counts: other sites' error boxes are not a wrong password. */
        if (!/adfs|dirsync\.pisd\.edu/i.test(location.href)) return false;
        const e = document.querySelector('#errorText, .error, #error');
        return e && e.textContent.trim().length > 0;
      }, null, { timeout: 60000 }).then(() => 'bad')
    ]).catch(() => 'timeout');
    if (outcome === 'bad') throw new AuthError('Wrong username or password.');
    if (outcome !== 'ok' && outcome !== 'sky') throw new ScrapeError('signin', 'stuck');
    signedIn();
    landed = outcome;
    }
    /* On the Skyward route ClassLink may pass through its home page on the way back. */
    if (landed === 'ok' && viaSky) { go('skyward', 'waiting to be passed on to Skyward'); landed = await page.waitForURL(SKYHOME, { timeout: 8000 }).then(() => 'sky', () => 'ok'); }

    say('Opening Skyward', 36);
    if (landed === 'sky') sky = page;
    else {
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
    }
    go('skyward', 'waiting for the Skyward home page');
    await sky.waitForURL(SKYHOME, { timeout: 90000 });
    const homeUrl = sky.url();

    say('Opening Student Grades', 50);
    go('gradesPage', 'finding Student Grades');
    const sg = sky.getByRole('link', { name: /Student Grades/i }).first();
    await sg.waitFor();
    if (trace) await trace.wiring(sky, 'home links', 'a').catch(() => {});
    go('gradesPage', 'clicking Student Grades');
    await press(sg);
    go('gradesPage', 'waiting for the Student Grades page');
    await sky.waitForURL(/Grading\/StudentSection/i);

    say('Reading your grades', 58);
    go('grades', 'reading the grade table');
    let grid = null, gridSnap = '';
    for (let i = 0; i < 70; i++) {
      gridSnap = await snapOf(sky);
      grid = parseGrades(gridSnap);
      if (grid.heads && grid.rows.length) break;
      await sky.waitForTimeout(400);
    }
    if (!grid.heads || !grid.rows.length) {
      at = grid.heads ? 'grade table has headers but no class rows' : 'no grade table headers found';
      throw new ScrapeError('grades', 'layout');
    }

    if (trace) await trace.wiring(sky, 'grade cells', 'td a, td button').catch(() => {});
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
      ...(ex.att ? { att: ex.att } : {}), ...(ex.msgs ? { msgs: ex.msgs } : {}), ...(ex.hist ? { hist: ex.hist } : {}), ...(ex.canvas ? { canvas: ex.canvas } : {}) });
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
    /* Faster: mark the grade cell's link/button in one pass inside the page. Matches the class
       button's text with spaces removed; falls back to target() if the page differs. */
    const markTarget = t => sky.evaluate(({ key, idx, link }) => {
      document.querySelectorAll('[data-gb-target]').forEach(e => e.removeAttribute('data-gb-target'));
      const norm = x => (x || '').replace(/\s+/g, '').toLowerCase();
      for (const tr of document.querySelectorAll('tr, [role=row]')) {
        const b = tr.querySelector('button, [role=button]');
        if (!b || !norm(b.textContent).startsWith(key)) continue;
        const cells = [...tr.children].filter(c => /^(TD|TH)$/.test(c.tagName) || /cell/.test(c.getAttribute('role') || ''));
        const el = cells[idx] && cells[idx].querySelector(link ? 'a, [role=link]' : 'button, [role=button]');
        if (el) { el.setAttribute('data-gb-target', ''); return true; }
      }
      return false;
    }, { key: (t._row.name + t._row.sub).replace(/\s+/g, '').toLowerCase(), idx: t._idx, link: !!t._link }).catch(() => false);
    const findTarget = async t => (await markTarget(t)) ? sky.locator('[data-gb-target]').first() : await target(t);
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
    let saw6040 = false;
    const majorMinor = rep => rep.cats.length > 0 && rep.cats.every(k => /^(major|minor)\b/i.test(k.name));
    const skipCalc = rep => saw6040 && majorMinor(rep);
    const noteWeights = rep => {
      const mj = rep.cats.find(k => /^major/i.test(k.name)), mn = rep.cats.find(k => /^minor/i.test(k.name));
      if (mj && mn && mj.weight === 60 && mn.weight === 40) saw6040 = true;
    };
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
      const el = await findTarget(t);
      if (!el) throw layoutErr('no clickable grade');
      let opened = null;
      const onPage = p => { p.opener().then(o => { if (!opened && o === sky) opened = p; }, () => {}); };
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
              const p = await panelSnap(); if (p && p !== panel0) return 'inline';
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
        let got = await settle(t._link ? 60 : 30);
        if (got === 'tab') return { page: opened, how: 'tab' };
        if (got === 'nav') return await sameTab();
        if (got === 'inline') {
          const { rep, snap } = await readPanel(panel0);
          if (rep) {
            const box = await panelBox();
            const calc = box && box.getByRole('button', { name: /Calculation/i }).first();
            if (!skipCalc(rep) && calc && await calc.count().catch(() => 0)) {
              try {
                await calc.click({ timeout: 5000 });
                const dlg = sky.getByRole('dialog').last();
                await dlg.getByRole('row').nth(1).waitFor({ timeout: 6000 });
                applyWeights(rep, parseWeights(await dlg.ariaSnapshot()));
              } catch (e) { /* weights are optional */ }
              await closeDlg();
              noteWeights(rep);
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
          if (pr && !skipCalc(rep)) try {
            await pr.getByRole('button', { name: /Calculation/i }).first().click({ timeout: 8000 });
            const dlg = pr.getByRole('dialog').first();
            await dlg.getByRole('row').nth(1).waitFor({ timeout: 8000 });
            applyWeights(rep, parseWeights(await dlg.ariaSnapshot()));
          } catch (e) { /* weights are optional */ }
          noteWeights(rep);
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
    /* Attendance, messages and past years are extras: they run one after another in their own
       tab after the progress reports (the free plan's small CPU is faster doing one thing at a
       time), never fail the refresh, and each gives up after ATT_MS. Each opens through Skyward
       home and a click, as a student would: jumping straight to a page's address made Skyward
       end the session on 12/22. */
    const extra = async (name, parse, has, fail) => {
      const links = EXTRA_LINKS[name];
      const ta = Date.now();
      let ap = null, astep = 'opening Skyward home in a new tab', timer = null;
      const poll = async n => {
        let out = null;
        for (let i = 0; i < n; i++) {
          await ap.waitForTimeout(i ? 600 : 300);
          out = parse(await snapOf(ap, 4000));
          if (has(out) || out.empty) return out;
        }
        return out;
      };
      const run = (async () => {
        ap = await ctx.newPage();
        await ap.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
        astep = 'finding the ' + name + ' link';
        let link = null;
        for (let i = 0; i < 20 && !link; i++) {
          for (const re of links) { const l = ap.getByRole('link', { name: re }).first(); if (await l.count()) { link = l; break; } }
          if (!link) await ap.waitForTimeout(500);
        }
        if (!link) throw Object.assign(new Error('layout'), { layout: true });
        astep = 'opening ' + name;
        const before = ap.url();
        const pop = ctx.waitForEvent('page', { predicate: async p => (await p.opener().catch(() => null)) === ap, timeout: 4000 }).catch(() => null);
        await link.click({ timeout: 5000 });
        const tab = await Promise.race([pop, ap.waitForURL(u => u.href !== before, { timeout: 4000 }).then(() => null, () => null)]);
        if (tab) { await ap.close().catch(() => {}); ap = tab; }
        astep = 'reading ' + name;
        const out = await poll(16);
        if (!out || (!has(out) && !out.empty)) throw Object.assign(new Error('layout'), { layout: true });
        return out;
      })();
      run.catch(() => {});
      const cap = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('Timeout ' + ATT_MS + 'ms exceeded'), { name: 'TimeoutError' })), ATT_MS); });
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
        clearTimeout(timer);
        if (ap) await ap.close().catch(() => {});
      }
    };
    /* Canvas, after the Skyward extras: opens Canvas's SSO sign-in, which goes through the PISD
       ClassLink page this refresh already signed in at (if ClassLink asks again, its PISD button
       is pressed once and ADFS remembers the sign-in). Never fails the refresh; gives up after
       ATT_MS. Logs only counts, the step, and what kind of page it ended on. */
    const CB = new URL(CANVAS), CPATH = CB.pathname.replace(/\/+$/, '');
    const canvasPath = u => { try { const x = new URL(String(u)); return x.host === CB.host && x.pathname.startsWith(CPATH) ? x.pathname.slice(CPATH.length) || '/' : null; } catch { return null; } };
    const pageKind = u => {
      const p = canvasPath(u);
      if (p != null) return /^\/login/i.test(p) ? 'canvas sign-in' : 'canvas';
      if (isLaunchpad(u)) return 'classlink';
      try { const hst = new URL(String(u)).host; return /classlink/i.test(hst) ? 'classlink' : /instructure/i.test(hst) ? 'instructure' : PLANO.test(String(u)) ? 'plano' : 'other'; } catch { return 'other'; }
    };
    const readCanvas = async () => {
      const ta = Date.now();
      let cp = null, cstep = 'opening Canvas', timer = null, status = null, signMs = 0;
      const run = (async () => {
        cp = await ctx.newPage();
        await cp.goto(CANVAS + '/login/saml', { waitUntil: 'commit', timeout: 20000 });
        cstep = 'signing in to Canvas through Webdesk';
        let pressed = false;
        for (let i = 0; i < 60; i++) {
          const p = canvasPath(cp.url());
          if (p != null && (!/^\/login/i.test(p) || /^\/login\/canvas/i.test(p))) break;
          if (!pressed && isLaunchpad(cp.url())) {
            const b = cp.getByRole('button', { name: /PISD Network Login|Sign in with SAML/i }).first();
            if (await b.count().catch(() => 0)) { pressed = true; await clickThrough(b, u => !isLaunchpad(u), 15000, cp); continue; }
          }
          await cp.waitForTimeout(500);
        }
        const p = canvasPath(cp.url());
        if (p == null || /^\/login/i.test(p)) throw Object.assign(new Error('layout'), { layout: true });
        cstep = 'reading Canvas';
        signMs = Date.now() - ta;
        /* Canvas may still be moving on to its dashboard: if that interrupts the read, read again. */
        const out = await cp.evaluate(CANVAS_READ, CANVAS).catch(async () => { await cp.waitForLoadState('domcontentloaded'); return cp.evaluate(CANVAS_READ, CANVAS); });
        if (!out || out.status) { status = out ? out.status : null; throw Object.assign(new Error('layout'), { layout: true }); }
        return out;
      })();
      run.catch(() => {});
      const cap = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('Timeout ' + ATT_MS + 'ms exceeded'), { name: 'TimeoutError' })), ATT_MS); });
      try {
        const out = await Promise.race([run, cap]);
        console.log('canvas ok ' + JSON.stringify({ courses: out.courses.length, items: out.items.length, signSecs: Math.round(signMs / 100) / 10, secs: Math.round((Date.now() - ta) / 100) / 10 }));
        return out;
      } catch (e) {
        const info = { step: cstep, reason: e && e.layout ? 'layout' : classify(e), api: apiOf(e) };
        if (cp && !cp.isClosed()) info.landed = pageKind(cp.url());
        if (status) info.status = status;
        console.error('canvas skipped ' + JSON.stringify(info));
        return { err: true, courses: [], items: [] };
      } finally {
        clearTimeout(timer);
        if (cp) await cp.close().catch(() => {});
      }
    };
    const runExtras = async () => {
      const ex = {};
      if (homeUrl) await skyExtras(ex);
      if (CANVAS_ON && canvas) { say('Reading Canvas', 99); ex.canvas = await readCanvas(); }
      return ex;
    };
    const skyExtras = async ex => {
      if (ATTENDANCE) ex.att = await extra('attendance', parseAttendance, x => x.rows.length, { err: true, heads: null, rows: [] });
      if (MESSAGES) ex.msgs = await extra('messages', parseMessages, x => x.rows.length, { err: true, heads: null, rows: [] });
      if (HISTORY && history) ex.hist = await extra('history', parseHistory, x => x.years.reduce((n, y) => n + y.rows.length, 0), { err: true, years: [] });
    };
    if (jobs.length) {
      go('details', 'reading progress reports');
      say('Reading assignments (0 of ' + jobs.length + ')', 66);
      const r0 = Date.now();
      await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, work));
      repMs = Date.now() - r0;
      /* Assignments are in: show them now, while attendance, messages and Canvas load. */
      partial(Object.assign(strip(), { stage: 'details' }));
    }
    go('extras', 'reading attendance, messages and Canvas');
    say('Reading attendance and messages', 98);
    const ex = await runExtras();
    go('done', '');
    say('Done', 100);
    console.log('scrape ok ' + JSON.stringify({ secs: secs(), reports: (TOTAL - failed) + '/' + TOTAL, how: hows, readSecs: Math.round(repMs / 100) / 10, route, stages: times }));
    return strip(ex);
  } catch (e) {
    if (e instanceof AuthError) { console.log('scrape stopped: wrong username or password (' + secs() + 's)'); throw e; }
    const err = e instanceof ScrapeError ? e : new ScrapeError(stage, classify(e));
    const info = { stage: err.stage, step: at, reason: err.reason, api: e instanceof ScrapeError ? null : apiOf(e), secs: secs() };
    info.diag = await diagOf(sky && !sky.isClosed() ? sky : page).catch(() => null);
    console.error('scrape failed ' + JSON.stringify(info));
    throw err;
  } finally {
    if (trace) await trace.end().catch(() => {});
    if (ctx) await ctx.close().catch(() => {});
  }
}
