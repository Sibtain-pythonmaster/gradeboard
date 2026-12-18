import { chromium } from 'playwright';
import { parseGrades, parseReport, parseWeights, parseTree, find, clean } from './aria.js';

export class AuthError extends Error {}
export class ScrapeError extends Error {}

const LAUNCHPAD = process.env.GB_LAUNCHPAD || 'https://launchpad.classlink.com/pisd';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PARALLEL = Number(process.env.GB_PARALLEL || 3);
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

function summary(text) {
  const t = parseTree(text);
  const count = r => find(t, n => n.role === r).length;
  return { rows: count('row'), cells: count('cell'), columnheaders: find(t, n => n.role === 'columnheader').map(n => clean(n.name)).slice(0, 14), tables: count('table'), grids: count('grid') };
}

export async function scrape(username, password, { step = () => {}, partial = () => {}, details = 'current' } = {}) {
  let stage = 'start';
  const say = (label, pct) => { stage = label; step(label, pct); };
  say('Starting up', 3);
  const browser = await getBrowser();
  const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/Chicago' });
  await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
  ctx.setDefaultTimeout(45000);
  const page = await ctx.newPage();
  let sky = null;
  try {
    say('Opening Webdesk', 6);
    await page.goto(LAUNCHPAD, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /PISD Network Login/i }).click();
    await page.waitForURL(/adfs|dirsync\.pisd\.edu/i);
    say('Signing in to Plano ISD', 14);
    await page.locator('#userNameInput, input[name=UserName], input[type=password]').first().waitFor();
    const okU = await fillFirst(page, ['#userNameInput', 'input[name=UserName]', 'input[placeholder*="FirstName" i]', 'input[type=email]'], username);
    const okP = await fillFirst(page, ['#passwordInput', 'input[name=Password]', 'input[type=password]'], password);
    if (!okU || !okP) throw new ScrapeError('Could not find the Plano sign-in boxes.');
    await page.locator('#submitButton, input[type=submit], button[type=submit]').first().click();
    say('Checking your password', 24);
    const outcome = await Promise.race([
      page.waitForURL(/myapps\.classlink\.com/i, { timeout: 60000 }).then(() => 'ok'),
      page.waitForFunction(() => {
        const e = document.querySelector('#errorText, .error, #error');
        return e && e.textContent.trim().length > 0;
      }, null, { timeout: 60000 }).then(() => 'bad')
    ]).catch(() => 'timeout');
    if (outcome === 'bad') throw new AuthError('Wrong username or password.');
    if (outcome !== 'ok') throw new ScrapeError('Webdesk sign-in took too long or asked for something extra.');

    say('Opening Skyward', 36);
    const search = page.getByRole('combobox', { name: /Search/i }).first();
    await search.waitFor();
    await search.fill('Skyward');
    const opt = page.getByRole('option', { name: /^\s*Skyward\s*$/i }).first();
    await opt.waitFor();
    const popup = ctx.waitForEvent('page', { timeout: 60000 });
    await opt.click();
    sky = await popup;
    await sky.waitForURL(/PlanoISDTXSky\/Home/i, { timeout: 90000 });
    say('Opening Student Grades', 50);
    await sky.getByRole('link', { name: /Student Grades/i }).first().click();
    await sky.waitForURL(/Grading\/StudentSection/i);

    say('Reading your grades', 58);
    let grid = null, snap = '';
    for (let i = 0; i < 40; i++) {
      snap = await sky.locator('main').first().ariaSnapshot().catch(() => '');
      grid = parseGrades(snap);
      if (grid.heads && grid.rows.length) break;
      await sky.waitForTimeout(750);
    }
    if (!grid.heads || !grid.rows.length) {
      console.error('grid diag', JSON.stringify(summary(snap)));
      throw new ScrapeError('Could not read the Student Grades table.');
    }

    const periods = grid.heads.filter(h => h && !/^(class|missing)$/i.test(h));
    const classes = grid.rows.map((r, i) => {
      const pm = r.sub.match(/Period\s*(\S+)/i);
      return {
        id: 'c' + i + '-' + r.name.replace(/[^A-Z0-9]+/gi, '').slice(0, 24),
        name: r.name, period: pm ? pm[1] : '', time: r.sub.split('-').slice(1).join('-').trim(), teacher: '',
        missing: r.vals.Missing ? num(r.vals.Missing.text) || 0 : 0,
        terms: periods.filter(p => r.vals[p] && r.vals[p].text).map(p => ({
          bucket: p, label: p, letter: r.vals[p].text, pct: num(r.vals[p].text), cats: [], asg: [],
          _link: r.vals[p].link, _idx: r.vals[p].idx, _row: r
        }))
      };
    });
    const strip = () => ({ v: 1, at: new Date().toISOString(), source: 'skyward-qmlativ', periods,
      classes: classes.map(c => ({ ...c, terms: c.terms.map(({ _link, _idx, _row, ...t }) => t) })) });
    partial(strip());
    say('Got your grades', 66);

    const withGrades = periods.filter(p => isDetailPeriod(p) && classes.some(c => c.terms.some(t => t.label === p)));
    const want = details === 'all' ? withGrades : withGrades.slice(-1);
    const jobs = [];
    classes.forEach(c => c.terms.forEach(t => { if (want.includes(t.label) && t._link) jobs.push([c, t]); }));

    const TOTAL = jobs.length;
    let done = 0, lock = Promise.resolve();
    const openReport = async t => {
      let release;
      const prev = lock;
      lock = new Promise(r => { release = r; });
      await prev;
      try {
        const r = t._row;
        const row = sky.getByRole('row')
          .filter({ has: sky.getByRole('button', { name: new RegExp('^\\s*' + esc(r.name) + '\\s*' + esc(r.sub)) }) })
          .filter({ has: sky.getByRole('link') }).first();
        const link = row.getByRole('cell').nth(t._idx).getByRole('link').first();
        const pop = ctx.waitForEvent('page', { timeout: 30000 });
        await link.click();
        return await pop;
      } finally { release(); }
    };
    const work = async () => {
      for (;;) {
        const job = jobs.shift();
        if (!job) return;
        const [c, t] = job;
        let pr = null;
        try {
          pr = await openReport(t);
          await pr.getByText(/Description/).first().waitFor({ timeout: 30000 });
          const rep = parseReport(await pr.locator('main').first().ariaSnapshot());
          try {
            await pr.getByRole('button', { name: /Calculation/i }).first().click({ timeout: 8000 });
            const dlg = pr.getByRole('dialog').first();
            await dlg.getByRole('row').nth(1).waitFor({ timeout: 8000 });
            const w = parseWeights(await dlg.ariaSnapshot());
            rep.cats.forEach(k => { const m = w.find(x => x.name.toLowerCase() === k.name.toLowerCase()); if (m) k.weight = m.weight; });
          } catch (e) { /* weights are optional */ }
          if (rep.teacher && !c.teacher) c.teacher = rep.teacher;
          if (rep.pct != null) t.pct = rep.pct;
          t.start = rep.start; t.end = rep.end;
          t.cats = rep.cats.filter(k => rep.asg.some(a => a.cat === k.name));
          t.asg = rep.asg;
        } catch (e) {
          t.err = true;
          console.error('report failed:', e && e.message && e.message.split('\n')[0]);
        } finally {
          if (pr) await pr.close().catch(() => {});
          done++;
          say('Reading assignments (' + done + ' of ' + TOTAL + ')', 66 + Math.round(done / Math.max(1, TOTAL) * 32));
        }
      }
    };
    if (jobs.length) {
      say('Reading assignments (0 of ' + jobs.length + ')', 66);
      await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, work));
    }
    say('Done', 100);
    return strip();
  } catch (e) {
    if (!(e instanceof AuthError)) console.error('failed at stage:', stage, '-', e && e.message && e.message.split('\n')[0]);
    throw e;
  } finally {
    await ctx.close().catch(() => {});
  }
}
