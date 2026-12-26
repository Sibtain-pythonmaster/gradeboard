/* Signs in with plain requests instead of loading pages in the browser. The route is the one a
   student's browser takes (mapped 2026-12-25 from the public pages):
     Skyward "Sign In with ClassLink" → ClassLink → the PISD button's address → Plano's ADFS form
     → back through ClassLink → Skyward home.
   Each stop is either a redirect or a small form that a script submits by itself, so no page has
   to be drawn. The requests share the browser context's cookies, so whatever happens here the
   browser can carry on from it. Nothing in this file logs or keeps a password, a token or an
   address: errors carry only the step and the kind of page. */

import { maskUrl } from './trace.js';

const ENT = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", '#39': "'" };
export const unent = s => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
  ENT[e.toLowerCase()] || (/^#x/i.test(e) ? String.fromCodePoint(parseInt(e.slice(2), 16)) : /^#\d/.test(e) ? String.fromCodePoint(+e.slice(1)) : m));
const attr = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i').exec(tag); return m ? unent(m[1] ?? m[2]) : null; };

/* Every form on a page: where it goes and its fields. Unticked boxes and buttons are left out,
   as a browser would. */
export function formsOf(html, base) {
  return (String(html).match(/<form\b[\s\S]*?<\/form>/gi) || []).map(f => {
    const open = /^<form\b[^>]*>/i.exec(f)[0], fields = {}, types = [];
    for (const i of f.match(/<input\b[^>]*>/gi) || []) {
      const name = attr(i, 'name'), type = (attr(i, 'type') || 'text').toLowerCase();
      types.push(type);
      if (name && !/^(submit|button|image|checkbox|radio)$/.test(type)) fields[name] = attr(i, 'value') || '';
    }
    let action = null;
    try { action = new URL(attr(open, 'action') || base, base).href; } catch { /* not an address */ }
    return { action, method: (attr(open, 'method') || 'get').toLowerCase(), fields, types };
  });
}
/* A hand-over form: it carries a SAML message, or has only hidden fields and a script submits it. */
export function autoForm(html, base) {
  return formsOf(html, base).find(f => f.action && f.method === 'post' && !f.types.includes('password') &&
    ('SAMLResponse' in f.fields || 'SAMLRequest' in f.fields || (Object.keys(f.fields).length && f.types.every(t => /^(hidden|submit)$/.test(t)) && /\.submit\(\)/.test(html)))) || null;
}
/* Plano's sign-in form, or null. */
export const loginForm = (html, base) => formsOf(html, base).find(f => f.action && f.types.includes('password') && 'UserName' in f.fields && 'Password' in f.fields) || null;
/* What Plano's page shows after a wrong password. Its own scripts mention the box too, so they go first. */
export const loginError = html => { const m = /id="errorText"[^>]*>([\s\S]*?)</i.exec(String(html).replace(/<script\b[\s\S]*?<\/script>/gi, '')); return !!(m && unent(m[1]).trim()); };
/* Plano's page puts the domain in front of a plain username before sending it. */
export const domainUser = u => /[@\\]/.test(u) ? u : 'ad.pisd.edu\\' + u;
/* ClassLink's sign-in page carries its settings as JSON. */
export function idConfig(html) {
  const m = /var IdConfig\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/.exec(String(html));
  try { const c = m && JSON.parse(m[1]); return c && c.loginpage && c.customlogin && c.urls ? c : null; } catch { return null; }
}
/* "location.replace('/x')" in a page that has nothing else to do. */
export function scriptJump(html, base) {
  const m = /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>\s]+)/i.exec(html) || /(?:^|[^\w.])(?:window\.|document\.|top\.|self\.)?location(?:\.href)?\s*(?:=|\.replace\(|\.assign\()\s*["']([^"']+)["']/i.exec(html);
  try { return m ? new URL(unent(m[1]), base).href : null; } catch { return null; }
}

/* reason: 'refused' (wrong password), 'stuck' (a page we can't pass), 'timeout' or 'network'.
   sent: the password had gone out. accepted: Plano had taken it. */
export class FastError extends Error {
  constructor(reason, info) { super(reason); Object.assign(this, { reason }, info); }
}

/* req: the browser context's request client. start: Skyward's "sign in with ClassLink" address.
   plano / done: tests for Plano's sign-in host and for the page we want. hosts: the only sites
   forms and jumps may lead to. Returns the final address. */
export async function httpSignIn(req, { username, password, start, plano, done, hosts, timeout = 20000, onAccepted = () => {} }) {
  let sent = false, accepted = false, pressed = false, at = 'Skyward’s ClassLink sign-in', url = start, html = '';
  const fail = (reason, extra = {}) => { throw new FastError(reason, { step: at, sent, accepted, ...extra }); };
  const allowed = u => { try { const x = new URL(u); return hosts.test(x.host); } catch { return false; } };
  const send = async (u, form) => {
    if (!allowed(u)) fail('stuck', { page: 'unknown site' });
    let r;
    try { r = await (form ? req.post(u, { form, timeout, maxRedirects: 15 }) : req.get(u, { timeout, maxRedirects: 15 })); html = await r.text(); }
    catch (e) { fail(/timed? ?out|Timeout/i.test(String(e && e.message)) ? 'timeout' : 'network'); }
    url = r.url();
    const status = r.status();
    r.dispose().catch(() => {});
    if (status >= 400) fail('stuck', { status });
  };
  await send(start);
  for (let hop = 0; hop < 14; hop++) {
    if (done(url)) return url;
    const lf = plano(url) && loginForm(html, url);
    if (lf) {
      /* Send the password once, only to Plano's own page. The form coming back means no. */
      if (sent) fail(loginError(html) && !accepted ? 'refused' : 'stuck', { page: 'plano sign-in' });
      if (!plano(lf.action)) fail('stuck', { page: 'plano sign-in' });
      at = 'Plano’s sign-in';
      sent = true;
      await send(lf.action, { ...lf.fields, UserName: domainUser(username), Password: password });
      continue;
    }
    /* Plano's own pages hold other hidden forms (sign-in options, password change): from there
       only a SAML answer is passed on. */
    const f = autoForm(html, url);
    if (f && (!plano(url) || 'SAMLResponse' in f.fields)) {
      if (sent && !accepted && 'SAMLResponse' in f.fields) { accepted = true; onAccepted(); at = 'going back to Skyward'; }
      await send(f.action, f.fields);
      continue;
    }
    const cfg = !pressed && idConfig(html);
    if (cfg) {
      /* The PISD button's script asks which sign-in service to use, then goes to its address. */
      pressed = true;
      at = 'ClassLink’s PISD button';
      const code = encodeURIComponent(cfg.customlogin.schoolcode || '');
      const opts = cfg.urls.adconnectorapi + '/authConfig/v1/loginOptions?code=' + code;
      let ver = 0;
      if (allowed(opts)) { await send(opts); try { ver = parseInt(JSON.parse(html).services.SAML.version); } catch { /* unknown */ } }
      if (ver !== 3) fail('stuck', { page: 'classlink service ' + (ver || 'unknown') });
      await send(cfg.urls.tmsapi + '/login/v3.0/authenticate?code=' + code + '&loginWith=saml');
      continue;
    }
    const j = scriptJump(html, url);
    if (j && j !== url && !plano(url)) { await send(j); continue; }
    fail('stuck', { page: maskUrl(url), forms: formsOf(html, url).length, scripts: (html.match(/<script\b/gi) || []).length });
  }
  fail('stuck', { page: 'too many hops' });
}
