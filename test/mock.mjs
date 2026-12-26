import http from 'http';
const PORT = Number(process.env.MOCK_PORT || 9999), ORIGIN = 'http://localhost:' + PORT;
const B = '<span>Blank</span>';
// Posted grades as buttons (Test.Buttons / Test.DeadButtons): clicking opens a Grade Details pop-up.
const gb = (v, c, p) => v ? `<td><button onclick="pick(${c},'${p}')">${v}</button></td>` : `<td>${B}</td>`;
const rowsOf = cell => classes.map(([n,p,v],ci)=>`<tr><td><button><span>${n}</span><span>${p}</span></button></td><td>${ci==2?'1':B}</td>${v.map((x,i)=>cell(x,ci,H[i])).join('')}</tr>`).join('');
const gc = (v, c, p) => v ? `<td><a href="javascript:void(0)" onclick="window.open('/PlanoISDTXSky/Gradebook/ProgressReport/x?c=${c}&p=${p}')">${v}</a></td>` : `<td>${B}</td>`;
const H = ['NW1','NW2','SE1','S1','NW3','NW4','SE2','S2','FIN'];
const classes = [['ALGEBRA II H','Period 1 - Year',['91','95','75','90','','','','','90']],['ADVISORY 10','Period 5 - Year',['','','','','','','','','']],['WORLD HISTORY AP','Period 6 - Year',['85','89','82','86','','','','','86']]];
// Test.User / good signs in. Test.NoSkyward hides Skyward in the app list; Test.NoGrades gets a grades page with no table.
// Test.JsHop: the way back from ADFS needs a script, so plain requests can't pass and the browser takes over.
const page = (b, t='x') => `<!doctype html><html><head><title>${t}</title></head><body>${b}</body></html>`;
// Who signed in, for scripts inside the pages (the cookie is set when ClassLink gets ADFS's answer).
const WHO = "decodeURIComponent((/(?:^|; )cl=([^;]*)/.exec(document.cookie)||[])[1]||'')";
// What a test may ask at /_stats: passwords sent to ADFS, and browser visits to Skyward's sign-in page.
const stats = { passwords: 0, signinPage: 0 };
// A form that submits itself, the way SAML answers travel.
const relay = (to, fields) => page(`<form method="POST" action="${to}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${v}"/>`).join('')}<noscript><input type="submit" value="Continue"/></noscript></form><script>window.setTimeout('document.forms[0].submit()', 0);</script>`, 'Working...');
const adfsPage = err => page(`<form method="post" id="loginForm" action="/adfs/ls/idpinitiatedsignon.aspx?SAMLRequest=x&amp;RelayState=y"><div id="error"><span id="errorText" for="" role="alert">${err}</span></div>
<input id="userNameInput" name="UserName" type="email" value=""/><input id="passwordInput" name="Password" type="password"/><input type="checkbox" name="Kmsi" id="kmsiInput" value="true"/><span id="submitButton" role="button" onclick="go()">Sign in</span><input id="optionForms" type="hidden" name="AuthMethod" value="FormsAuthentication"/></form>
<form id="options" method="post" action="/adfs/ls/idpinitiatedsignon.aspx"><script>function SelectOption(o){var i=document.getElementById('optionSelection');i.value=o;document.forms['options'].submit();return false}</script><input id="optionSelection" type="hidden" name="AuthMethod"/></form>
<script>function go(){var u=userNameInput;if(!/[@\\\\]/.test(u.value))document.forms.loginForm.UserName.value='ad.pisd.edu\\\\'+u.value;setTimeout(function(){document.forms.loginForm.submit()},300)}</script>`, 'Sign In');
const R = {
  // Like the real ClassLink page, the button only works once a script hooks it up, a moment after load.
  '/pisd': page(`<script type = "text/javascript" >var IdConfig = {"loginpage":true,"urls":{"adconnectorapi":"${ORIGIN}/clauth","tmsapi":"${ORIGIN}/tms"},"customlogin":{"schoolcode":"plano","customurl":"pisd"}};</script><button id="saml" type="submit">PISD Network Login</button><script>setTimeout(()=>saml.addEventListener('click',()=>{location='/tms/login/v3.0/authenticate?code=plano&loginWith=saml'}),1500)</script>`),
  // Skyward's own sign-in page: its ClassLink button (hooked up a moment after load) goes to the
  // launchpad with a SAML target, so after ADFS ClassLink returns straight to Skyward.
  '/PlanoISDTXSkySTS/Session/Signin': page(`<main><button id="cl" type="submit">Sign In with ClassLink</button></main><script>setTimeout(()=>cl.addEventListener('click',()=>{location='/sso?moduleid=samlidp&samltarget=x&schoolcode=pisd'}),500)</script>`),
  '/myapps.classlink.com/home': page(`<input role="combobox" aria-label="Search All Apps" oninput="lb.hidden=!/sky/i.test(this.value)||${WHO}==='Test.NoSkyward'"><div role="listbox" id="lb" hidden><div role="option" onclick="window.open('/PlanoISDTXSkySTS/SSO');">Skyward</div></div>`),
  '/PlanoISDTXSky/Home/StudentAccess/Home': page(`<main><a href="javascript:void(0)" onclick="location='/PlanoISDTXSky/Grading/StudentSection/StudentAccess?w=1'">Student Grades</a> <a href="/PlanoISDTXSky/Attendance/StudentAccess?a=1">Attendance</a> <a href="/PlanoISDTXSky/Messages/StudentAccess?m=1">Messages</a> <a href="/PlanoISDTXSky/AcademicHistory/StudentAccess?h=1">Academic History</a></main>`),
  // Messages: one table, newest first.
  '/PlanoISDTXSky/Messages/StudentAccess': page(`<main><h1>Messages</h1><table><thead><tr><th>From</th><th>Subject</th><th>Date</th><th>Message</th></tr></thead><tbody>
<tr><td>M Teacher0</td><td>Unit 4 test moved</td><td>12/15/2026</td><td>The Unit 4 test is now on Friday. Bring a calculator.</td></tr>
<tr><td>Teacher2, W</td><td>DBQ feedback</td><td>12/02/2026</td><td>Comments are posted on your DBQ.</td></tr>
</tbody></table></main>`),
  // Academic history: one table per school year under a heading.
  '/PlanoISDTXSky/AcademicHistory/StudentAccess': page(`<main><h1>Academic History</h1><h2>2025-2026 Grade 9</h2><table><thead><tr><th>Course</th><th>S1</th><th>S2</th><th>Credits</th></tr></thead><tbody>
<tr><td>ENGLISH 1 H</td><td>94</td><td>96</td><td>1.0</td></tr><tr><td>GEOMETRY H</td><td>91</td><td>89</td><td>1.0</td></tr><tr><td>BIOLOGY H</td><td>88</td><td>92</td><td>1.0</td></tr><tr><td>PE 1</td><td>100</td><td>100</td><td>1.0</td></tr>
</tbody></table><h2>2024-2025 Grade 8</h2><table><thead><tr><th>Course</th><th>S1</th><th>S2</th><th>Credits</th></tr></thead><tbody>
<tr><td>ALGEBRA 1 H</td><td>97</td><td>95</td><td>1.0</td></tr>
</tbody></table></main>`),
  // Attendance: the date cell spans its day's rows, like a rowspan table.
  '/PlanoISDTXSky/Attendance/StudentAccess': page(`<main><h1>Attendance</h1><table><thead><tr><th>Date</th><th>Period</th><th>Class</th><th>Code</th><th>Description</th></tr></thead><tbody>
<tr><td rowspan="2">Tue 12/01/2026</td><td>1</td><td>ALGEBRA II H</td><td>PN</td><td>Parent Note - Ill</td></tr>
<tr><td>6</td><td>WORLD HISTORY AP</td><td>PN</td><td>Parent Note - Ill</td></tr>
<tr><td>Tue 11/10/2026</td><td>1</td><td>ALGEBRA II H</td><td>T</td><td>Tardy</td></tr>
</tbody></table></main>`),
  '/PlanoISDTXSky/Grading/StudentSection/StudentAccess': page(`<main id="m"></main><script>const mode=${WHO};setTimeout(()=>{if(mode==='Test.NoGrades'){m.innerHTML='<p>Grades are unavailable right now.</p>';return}m.innerHTML=\`<table><thead><tr><th>Class</th><th>Missing Assignments</th>${H.map(h=>`<th>${h}</th>`).join('')}</tr></thead></table><table><tbody>\`+(/Buttons|Inline/.test(mode)?\`${rowsOf(gb)}\`:\`${rowsOf(gc)}\`)+\`</tbody></table>\`},700);
function pick(c,p){if(mode==='Test.Inline'){inline(c,p);return}const d=document.createElement('div');d.setAttribute('role','dialog');d.setAttribute('aria-label','Grade Details');d.innerHTML='<h2>Grade Details</h2><p>Posted grade</p>'+(mode==='Test.DeadButtons'?'':'<a href="javascript:void(0)" id="pr">Progress Report</a>')+'<button id="cl">Close</button>';document.body.appendChild(d);const pr=d.querySelector('#pr');if(pr)pr.onclick=()=>window.open('/PlanoISDTXSky/Gradebook/ProgressReport/x?c='+c+'&p='+p);d.querySelector('#cl').onclick=()=>d.remove();addEventListener('keydown',e=>{if(e.key==='Escape')d.remove()},{once:true})}
function inline(c,p){let b=document.getElementById('panel');if(!b){b=document.createElement('div');b.id='panel';document.body.appendChild(b)}b.innerHTML='<p>Loading</p>';fetch('/PlanoISDTXSky/Gradebook/ProgressReport/x?c='+c+'&p='+p).then(r=>r.text()).then(h=>setTimeout(()=>{b.innerHTML='<a href="javascript:void(0)" id="pclose">Close</a>'+new DOMParser().parseFromString(h,'text/html').body.innerHTML;document.getElementById('pclose').onclick=()=>b.remove()},600))}
addEventListener('keydown',e=>{if(e.key==='Escape'&&mode==='Test.Inline'){const d=document.getElementById('d');if(d)d.hidden=true}})</script>`),
};
const report = (c, p) => page(`<main><div><span>CLASS ${c}</span><a href="#">M Teacher${c}</a><span>Period 1 - Year</span><span>${p}</span><span>10/19/2026-12/18/2026</span><span>95</span><span>94.85 %</span><button onclick="d.hidden=false">Calculations</button></div>
<table><tr><th></th><th>Description</th><th>Due Date</th><th>Score</th><th>Points Earned</th><th>Attempts</th></tr></table><table><tbody>
<tr><td>${B}</td><td><button>Major Grades</button></td><td>${B}</td><td>92.50%</td><td>185.00 / 200.00</td><td>${B}</td></tr>
<tr><td>${B}</td><td><a>Unit Test ${p}</a></td><td>11/05/2026</td><td>94.00%</td><td>94.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><a>Test 2</a></td><td>12/04/2026</td><td>91.00%</td><td>91.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><button>Minor Grades</button></td><td>${B}</td><td>96.88%</td><td>775.00 / 800.00</td><td>${B}</td></tr>
<tr><td>${B}</td><td><a>HW 1</a></td><td>10/23/2026</td><td>100.00%</td><td>100.00 / 100.00</td><td><a>1</a></td></tr>
</tbody></table></main><div role="dialog" id="d" hidden><table><tr><td>Major Grades</td><td>60.00</td><td>60.00</td></tr><tr><td>Minor Grades</td><td>40.00</td><td>40.00</td></tr></table></div>`);
// Canvas (planoisd.instructure.com in real life) under /canvas. Its SSO sign-in goes back through
// the PISD ClassLink page, which here just checks the cookie set at ADFS. Test.NoCanvas lands on
// Canvas's own password page. Its API answers JSON with Canvas's while(1); prefix, in pages.
const CV = ORIGIN + '/canvas';
const day = n => new Date(Date.now() + n * 864e5).toISOString();
const cookies = q => Object.fromEntries((q.headers.cookie || '').split(/;\s*/).filter(Boolean).map(x => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
const sub = (st, o = {}) => ({ workflow_state: st, missing: false, late: false, excused: false, score: null, submitted_at: null, ...o });
const asg = (id, cid, name, due, pts, s) => ({ id, name, due_at: day(due), points_possible: pts, html_url: CV + '/courses/' + cid + '/assignments/' + id, submission: s });
function canvas(q, s, u) {
  const who = cookies(q).cl || '', p = u.pathname.slice(7) || '/';
  const html = b => { s.setHeader('content-type', 'text/html'); s.end(page(b, 'Canvas')); };
  const json = (o, link) => { s.setHeader('content-type', 'application/json; charset=utf-8'); if (link) s.setHeader('Link', link); s.end('while(1);' + JSON.stringify(o)); };
  if (p === '/login/saml') { s.statusCode = 302; s.setHeader('location', !who ? '/pisd' : who === 'Test.NoCanvas' ? '/canvas/login/canvas' : '/canvas/sso'); s.end(); return; }
  if (p === '/sso') return html('<script>setTimeout(()=>location.replace("/canvas/?login_success=1"),300)</script>Signing in');
  if (p === '/login/canvas') return html('<h1>Log in to Canvas</h1><input aria-label="Email"><input type="password" aria-label="Password">');
  if (p === '/') return html('<h1>Dashboard</h1>');
  if (!who || who === 'Test.NoCanvas') { s.statusCode = 401; return json({ errors: [{ message: 'unauthorized' }] }); }
  if (p === '/api/v1/courses') return json([
    { id: 101, name: 'Algebra 2 Honors - P1', course_code: 'ALG2H', enrollments: [{ type: 'student', computed_current_score: 93.2, computed_current_grade: 'A' }] },
    { id: 102, name: 'AP World History - Period 6', course_code: 'APWH', enrollments: [{ type: 'student', computed_current_score: null }] },
    { id: 103, name: 'Staff Lounge', course_code: 'STAFF', enrollments: [{ type: 'teacher' }] }]);
  if (p === '/api/v1/courses/101/assignments') return u.searchParams.get('page') === '2'
    ? json([asg(3, 101, 'Quiz 4.2', -10, 20, sub('graded', { score: 18, submitted_at: day(-11) }))])
    : json([asg(1, 101, 'Unit 5 practice', 2, 10, sub('unsubmitted')), asg(2, 101, 'Unit 4 review', -3, 20, sub('unsubmitted', { missing: true }))], '<' + CV + '/api/v1/courses/101/assignments?page=2&per_page=100>; rel="next"');
  if (p === '/api/v1/courses/102/assignments') return json([asg(4, 102, 'DBQ outline', 5, 50, sub('submitted', { submitted_at: day(-1) }))]);
  s.statusCode = 404; json({ errors: [{ message: 'not found' }] });
}
const go = (s, to, set) => { if (set) s.setHeader('set-cookie', set); s.statusCode = 302; s.setHeader('location', to); s.end(); };
const html = (s, b, set) => { if (set) s.setHeader('set-cookie', set); s.setHeader('content-type', 'text/html'); s.end(b); };
const bodyOf = q => new Promise(r => { let b = ''; q.on('data', c => b += c).on('end', () => r(new URLSearchParams(b))); });
// The sign-in chain, as on the real sites: redirects, self-submitting forms and cookies.
async function signin(q, s, u) {
  const p = u.pathname, ck = cookies(q), body = q.method === 'POST' ? await bodyOf(q) : null;
  if (p === '/PlanoISDTXSkySTS/SSOAuthentication/CreateSAMLLoginRequest') return html(s, relay('/idp/sso', { SAMLRequest: 'x' })), true;
  if (p === '/idp/sso') return go(s, '/sso?moduleid=samlidp&samltarget=x&schoolcode=pisd'), true;
  // ClassLink remembers that this sign-in should end at Skyward.
  if (p === '/sso') return go(s, ck.cl ? '/clreturn' : '/pisd', 'clsession=sky; Path=/'), true;
  if (p === '/clauth/authConfig/v1/loginOptions') { s.setHeader('content-type', 'application/json'); s.end('{"services":{"SAML":{"version":"3"}}}'); return true; }
  if (p === '/tms/login/v3.0/authenticate') return go(s, '/adfs/ls/idpinitiatedsignon.aspx?SAMLRequest=x&RelayState=y'), true;
  if (p === '/adfs/ls/idpinitiatedsignon.aspx') {
    const answer = who => relay('/tms/acs', { SAMLResponse: Buffer.from(who).toString('base64'), RelayState: 'y' });
    if (!body) return html(s, ck.adfs ? answer(ck.adfs) : adfsPage('')), true;
    stats.passwords++;
    const who = (/^ad\.pisd\.edu\\(Test\.\w+)$/.exec(body.get('UserName') || '') || [])[1];
    if (!who || body.get('Password') !== 'good' || body.get('AuthMethod') !== 'FormsAuthentication') return html(s, adfsPage('Incorrect user ID or password.')), true;
    return html(s, answer(who), 'adfs=' + who + '; Path=/'), true;
  }
  if (p === '/tms/acs') return go(s, '/clreturn', 'cl=' + Buffer.from(body.get('SAMLResponse'), 'base64').toString() + '; Path=/'), true;
  if (p === '/clreturn') {
    if (ck.clsession !== 'sky' || ck.cl === 'Test.NoSkyward') return go(s, '/myapps.classlink.com/home'), true;
    if (ck.cl === 'Test.JsHop') return html(s, page('<div id="root">Loading</div><script>setTimeout(()=>{const p=["","PlanoISDTXSkySTS","SSO"];location=p.join("/")},300)</script>')), true;
    return html(s, relay('/PlanoISDTXSkySTS/SSO', { SAMLResponse: 'x' })), true;
  }
  if (p === '/PlanoISDTXSkySTS/SSO') return go(s, '/PlanoISDTXSky/Home/StudentAccess/Home?p=1', 'sky=1; Path=/'), true;
  if (p === '/PlanoISDTXSky/Home/StudentAccess/Home' && !ck.sky) return go(s, '/PlanoISDTXSkySTS/Session/Signin'), true;
  if (p === '/PlanoISDTXSkySTS/Session/Signin') stats.signinPage++;
  if (p === '/_stats') { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(stats)); return true; }
  return false;
}
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x');
  if (await signin(q, s, u)) return;
  if (u.pathname === '/canvas' || u.pathname.startsWith('/canvas/')) { canvas(q, s, u); return; }
  if (u.pathname.includes('/ProgressReport/')) { s.end(report(u.searchParams.get('c'), u.searchParams.get('p'))); return; }
  const b = R[u.pathname]; if (!b) { s.statusCode = 404; s.end('nf'); return; }
  s.setHeader('content-type','text/html'); s.end(b);
}).listen(PORT, () => console.log('mock up'));
