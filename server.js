import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { scrape, AuthError, ScrapeError, apiOf, getBrowser } from './scraper.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/* A stray rejected promise (say, a Playwright wait nobody awaited any more) must not take the
   whole site down mid-refresh. Log its type only: Playwright messages can quote selectors that
   contain class names. */
process.on('unhandledRejection', e => console.error('unhandled rejection ' + JSON.stringify({ name: (e && e.name) || typeof e })));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

/* ---------- remember-me tokens ----------
   The device keeps an encrypted blob of the login. Only this server's key (GB_KEY,
   set in Render) can open it, and the server keeps no copy. */
const KEY = (() => {
  const k = process.env.GB_KEY;
  if (k) return crypto.createHash('sha256').update(k).digest();
  console.warn('GB_KEY is not set: remember-me tokens will stop working after a restart.');
  return crypto.randomBytes(32);
})();
const TOKEN_DAYS = 180;
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}
function open(tok) {
  try {
    const b = Buffer.from(String(tok), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const o = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    if (!o.u || !o.p || Date.now() - o.t > TOKEN_DAYS * 864e5) return null;
    return o;
  } catch { return null; }
}
const userKey = u => crypto.createHash('sha256').update(String(u).toLowerCase()).digest('hex').slice(0, 16);

/* ---------- limits ---------- */
const hits = new Map();
function limited(key, max, ms) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < ms);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now); hits.set(key, arr);
  return false;
}
const badLogins = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some(t => now - t < 36e5)) hits.delete(k);
  for (const [k, v] of badLogins) if (now - v.t > 36e5) badLogins.delete(k);
  for (const [k, j] of jobs) if (now - j.made > 10 * 6e4) jobs.delete(k);
}, 6e4).unref();

/* ---------- job queue: one browser at a time keeps memory low ---------- */
const MAX_RUNNING = Number(process.env.GB_CONCURRENCY || 1);
const jobs = new Map();
const queue = [];
let running = 0;
function pump() {
  while (running < MAX_RUNNING && queue.length) {
    const job = queue.shift();
    running++;
    job.run().finally(() => { running--; pump(); });
  }
  queue.forEach((j, i) => { j.state.step = 'Waiting in line (' + (i + 1) + ' ahead)'; });
}

app.use(express.json({ limit: '4kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000',
    'Cache-Control': req.path.startsWith('/api') ? 'no-store' : 'no-cache'
  });
  next();
});

app.post('/api/refresh', (req, res) => {
  const ip = req.ip || 'x';
  if (limited('ip:' + ip, 12, 10 * 6e4)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes and try again.' });
  let { username, password, remember, token, details, history, canvas } = req.body || {};
  let fromToken = false;
  if (token) {
    const o = open(token);
    if (!o) return res.status(401).json({ error: 'Your saved login expired. Please sign in again.', signout: true });
    username = o.u; password = o.p; fromToken = true;
  }
  username = String(username || '').trim().replace(/@pisd\.edu$/i, '');
  password = String(password || '');
  if (!username || !password || username.length > 80 || password.length > 200) return res.status(400).json({ error: 'Enter your PISD username and password.' });
  const uk = userKey(username);
  const bad = badLogins.get(uk);
  if (bad && bad.n >= 3) return res.status(429).json({ error: 'That login failed several times. To avoid locking your PISD account, wait an hour or check your password in Webdesk first.', signout: fromToken });
  if (limited('u:' + uk, 6, 10 * 6e4)) return res.status(429).json({ error: 'You refreshed a lot just now. Give it a few minutes.' });

  const id = crypto.randomBytes(16).toString('hex');
  const state = { step: 'Starting', pct: 1, done: false, made: Date.now() };
  const job = {
    made: Date.now(), state,
    run: async () => {
      try {
        const data = await scrape(username, password, { step: (s, p) => { state.step = s; if (p != null) state.pct = p; }, partial: d => { state.partial = d; state.pseq = (state.pseq || 0) + 1; },
          /* The password worked: clear strikes and hand out the remember-me token now, so a student who closes the page while assignments load stays signed in. */
          signedIn: () => { badLogins.delete(uk); if (remember && !fromToken && !state.token) state.token = seal({ u: username, p: password, t: Date.now() }); },
          details: details === 'all' ? 'all' : 'current', history: history === true, canvas: canvas !== false });
        badLogins.delete(uk);
        state.data = data; state.partial = null; state.pct = 100;
        if (remember && !fromToken && !state.token) state.token = seal({ u: username, p: password, t: Date.now() });
        if (fromToken) state.token = token;
      } catch (e) {
        if (e instanceof AuthError) {
          const b = badLogins.get(uk) || { n: 0, t: Date.now() };
          b.n++; b.t = Date.now(); badLogins.set(uk, b);
          state.error = 'Wrong PISD username or password.';
          state.signout = fromToken;
        } else if (e instanceof ScrapeError) {
          /* The message names the step that failed; scraper.js already logged stage and diagnostics. */
          state.error = e.message;
        } else {
          state.error = 'Couldn\u2019t get your grades this time. Try again in a minute.';
          console.error('scrape failed (unexpected) ' + JSON.stringify({ name: e && e.name, api: apiOf(e) }));
        }
      } finally {
        password = null;
        state.done = true;
      }
    }
  };
  warm();
  jobs.set(id, job);
  queue.push(job);
  pump();
  res.json({ job: id });
});

app.get('/api/job/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).json({ error: 'That refresh expired. Try again.' });
  const s = j.state;
  if (s.done) jobs.delete(req.params.id);
  const out = { step: s.step, pct: s.pct, done: s.done, data: s.data, token: s.token, error: s.error, signout: s.signout };
  /* Early results: the grade grid, then again once assignments are read (before the extras). */
  if (!s.done && s.partial && j.sentSeq !== s.pseq) { out.partial = s.partial; j.sentSeq = s.pseq; }
  res.json(out);
});

app.get('/healthz', (req, res) => res.json({ ok: true }));
/* Public settings for the page. The Google client ID isn't a secret: Google shows it to anyone who signs in. */
// Public OAuth client ID (not a secret) from the owner's Google Cloud project "Gradeboard".
const GOOGLE_CLIENT_ID = process.env.GB_GOOGLE_CLIENT_ID ?? '400606142789-9dovd4lkflegj4jv8f3ik260e3668kdq.apps.googleusercontent.com';
app.get('/api/config', (req, res) => res.json({ google: GOOGLE_CLIENT_ID }));

/* Warm Chromium only when someone opens the site, so start-up stays fast and the
   browser is usually ready by the time they finish typing their password. */
let warming = false;
function warm() {
  if (warming) return;
  warming = true;
  getBrowser().then(() => console.log('browser warm')).catch(e => { warming = false; console.error('browser warm-up failed:', e.message); });
}
app.get(['/', '/index.html'], (req, res, next) => { warm(); next(); });
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const port = process.env.PORT || 10000;
app.listen(port, () => console.log('Gradeboard listening on ' + port));
