import http from 'http';
const B = '<span>Blank</span>';
// Posted grades as buttons (Test.Buttons / Test.DeadButtons): clicking opens a Grade Details pop-up.
const gb = (v, c, p) => v ? `<td><button onclick="pick(${c},'${p}')">${v}</button></td>` : `<td>${B}</td>`;
const rowsOf = cell => classes.map(([n,p,v],ci)=>`<tr><td><button><span>${n}</span><span>${p}</span></button></td><td>${ci==2?'1':B}</td>${v.map((x,i)=>cell(x,ci,H[i])).join('')}</tr>`).join('');
const gc = (v, c, p) => v ? `<td><a href="javascript:void(0)" onclick="window.open('/PlanoISDTXSky/Gradebook/ProgressReport/x?c=${c}&p=${p}')">${v}</a></td>` : `<td>${B}</td>`;
const H = ['NW1','NW2','SE1','S1','NW3','NW4','SE2','S2','FIN'];
const classes = [['ALGEBRA II H','Period 1 - Year',['91','95','75','90','','','','','90']],['ADVISORY 10','Period 5 - Year',['','','','','','','','','']],['WORLD HISTORY AP','Period 6 - Year',['85','89','82','86','','','','','86']]];
// Test.User / good signs in. Test.NoSkyward hides Skyward in the app list; Test.NoGrades gets a grades page with no table.
const page = (b, t='x') => `<!doctype html><html><head><title>${t}</title></head><body>${b}</body></html>`;
const R = {
  // Like the real ClassLink page, the button only works once a script hooks it up, a moment after load.
  '/pisd': page(`<button id="saml" type="submit">PISD Network Login</button><script>setTimeout(()=>saml.addEventListener('click',()=>{location='/adfs/ls/idpinitiatedsignon.aspx'}),1500)</script>`),
  // Skyward's own sign-in page: its ClassLink button (hooked up a moment after load) goes to the
  // launchpad with a SAML target, so after ADFS ClassLink returns straight to Skyward.
  '/PlanoISDTXSkySTS/Session/Signin': page(`<main><button id="cl" type="submit">Sign In with ClassLink</button></main><script>setTimeout(()=>cl.addEventListener('click',()=>{location='/sso?moduleid=samlidp&samltarget=x&schoolcode=pisd'}),500)</script>`),
  '/sso': page(`<script>sessionStorage.samlT='1';location.replace('/pisd')</script>`),
  '/adfs/ls/idpinitiatedsignon.aspx': page(`<input id="userNameInput"><input id="passwordInput" type="password"><span id="submitButton" role="button" onclick="setTimeout(()=>{if(passwordInput.value==='good'&&/^Test\\./.test(userNameInput.value)){localStorage.mode=userNameInput.value;location=sessionStorage.samlT&&userNameInput.value!=='Test.NoSkyward'?'/PlanoISDTXSkySTS/SSO':'/myapps.classlink.com/home'}else errorText.textContent='Incorrect user ID or password.'},300)">Sign in</span><span id="errorText"></span>`),
  '/myapps.classlink.com/home': page(`<input role="combobox" aria-label="Search All Apps" oninput="lb.hidden=!/sky/i.test(this.value)||localStorage.mode==='Test.NoSkyward'"><div role="listbox" id="lb" hidden><div role="option" onclick="window.open('/PlanoISDTXSkySTS/SSO');">Skyward</div></div>`),
  '/PlanoISDTXSkySTS/SSO': page(`<script>setTimeout(()=>location='/PlanoISDTXSky/Home/StudentAccess/Home?p=1',400)</script>Redirecting`),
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
  '/PlanoISDTXSky/Grading/StudentSection/StudentAccess': page(`<main id="m"></main><script>setTimeout(()=>{if(localStorage.mode==='Test.NoGrades'){m.innerHTML='<p>Grades are unavailable right now.</p>';return}m.innerHTML=\`<table><thead><tr><th>Class</th><th>Missing Assignments</th>${H.map(h=>`<th>${h}</th>`).join('')}</tr></thead></table><table><tbody>\`+(/Buttons|Inline/.test(localStorage.mode)?\`${rowsOf(gb)}\`:\`${rowsOf(gc)}\`)+\`</tbody></table>\`},700);
function pick(c,p){if(localStorage.mode==='Test.Inline'){inline(c,p);return}const d=document.createElement('div');d.setAttribute('role','dialog');d.setAttribute('aria-label','Grade Details');d.innerHTML='<h2>Grade Details</h2><p>Posted grade</p>'+(localStorage.mode==='Test.DeadButtons'?'':'<a href="javascript:void(0)" id="pr">Progress Report</a>')+'<button id="cl">Close</button>';document.body.appendChild(d);const pr=d.querySelector('#pr');if(pr)pr.onclick=()=>window.open('/PlanoISDTXSky/Gradebook/ProgressReport/x?c='+c+'&p='+p);d.querySelector('#cl').onclick=()=>d.remove();addEventListener('keydown',e=>{if(e.key==='Escape')d.remove()},{once:true})}
function inline(c,p){let b=document.getElementById('panel');if(!b){b=document.createElement('div');b.id='panel';document.body.appendChild(b)}b.innerHTML='<p>Loading</p>';fetch('/PlanoISDTXSky/Gradebook/ProgressReport/x?c='+c+'&p='+p).then(r=>r.text()).then(h=>setTimeout(()=>{b.innerHTML='<a href="javascript:void(0)" id="pclose">Close</a>'+new DOMParser().parseFromString(h,'text/html').body.innerHTML;document.getElementById('pclose').onclick=()=>b.remove()},600))}
addEventListener('keydown',e=>{if(e.key==='Escape'&&localStorage.mode==='Test.Inline'){const d=document.getElementById('d');if(d)d.hidden=true}})</script>`),
};
const report = (c, p) => page(`<main><div><span>CLASS ${c}</span><a href="#">M Teacher${c}</a><span>Period 1 - Year</span><span>${p}</span><span>10/19/2026-12/18/2026</span><span>95</span><span>94.85 %</span><button onclick="d.hidden=false">Calculations</button></div>
<table><tr><th></th><th>Description</th><th>Due Date</th><th>Score</th><th>Points Earned</th><th>Attempts</th></tr></table><table><tbody>
<tr><td>${B}</td><td><button>Major Grades</button></td><td>${B}</td><td>92.50%</td><td>185.00 / 200.00</td><td>${B}</td></tr>
<tr><td>${B}</td><td><a>Unit Test ${p}</a></td><td>11/05/2026</td><td>94.00%</td><td>94.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><a>Test 2</a></td><td>12/04/2026</td><td>91.00%</td><td>91.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><button>Minor Grades</button></td><td>${B}</td><td>96.88%</td><td>775.00 / 800.00</td><td>${B}</td></tr>
<tr><td>${B}</td><td><a>HW 1</a></td><td>10/23/2026</td><td>100.00%</td><td>100.00 / 100.00</td><td><a>1</a></td></tr>
</tbody></table></main><div role="dialog" id="d" hidden><table><tr><td>Major Grades</td><td>60.00</td><td>60.00</td></tr><tr><td>Minor Grades</td><td>40.00</td><td>40.00</td></tr></table></div>`);
http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.includes('/ProgressReport/')) { s.end(report(u.searchParams.get('c'), u.searchParams.get('p'))); return; }
  const b = R[u.pathname]; if (!b) { s.statusCode = 404; s.end('nf'); return; }
  s.setHeader('content-type','text/html'); s.end(b);
}).listen(9999, () => console.log('mock up'));
