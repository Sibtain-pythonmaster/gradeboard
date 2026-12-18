import { JSDOM } from '/home/claude/gradeboard/node_modules/jsdom/lib/api.js';
import { readGradesGrid, readProgressReport, readWeights } from '../scraper.js';
const run = (html, fn) => { const d = new JSDOM(html, { runScripts: 'outside-only' }); d.window.eval('var __f=' + fn.toString()); return d.window.eval('__f()'); };
const B = '<span class="sr">Blank</span>';
const gc = v => v ? `<td><a href="javascript:void(0)">${v}</a></td>` : `<td>${B}</td>`;
const row = (n, p, vals) => `<tr><td><button><span>${n}</span><span>${p}</span></button></td><td>${B}</td>${vals.map(gc).join('')}</tr>`;
const grid = `<main><table><thead><tr><th>Class</th><th>Missing Assignments</th>${['NW1','NW2','SE1','S1','NW3','NW4','SE2','S2','FIN'].map(h=>`<th>${h}</th>`).join('')}</tr></thead></table>
<table><tbody>${row('ALGEBRA II H','Period 1 - Year',['91','95','75','90','','','','','90'])}${row('ADVISORY 10','Period 5 - Year',['','','','','','','','',''])}${row('WORLD HISTORY AP','Period 6 - Year',['85','89','82','86','','','','','86'])}</tbody></table>
<table><tbody><tr><td><button><span>ALGEBRA II H</span><span>Period 1 - Year</span></button></td></tr></tbody></table></main>`;
const g = run(grid, readGradesGrid);
console.log('heads', g.heads.join(','));
console.log(g.rows.map(r => r.name + ' | ' + r.sub + ' | ' + Object.entries(r.vals).filter(([k,v])=>v.text).map(([k,v])=>k+'='+v.text+(v.link?'*':'')).join(' ')).join('\n'));
const rep = `<header><a>Skip</a></header><main><div><span>ALGEBRA II H</span><a href="#">M Maghazy</a><span>Period 1 - Year</span><span>NW2</span><span>10/19/2026-12/18/2026</span><span>95</span><button aria-label="View Grade Information"></button><span>94.85 %</span><button>Calculations</button></div>
<table><tr><th></th><th>Description</th><th>Due Date</th><th>Score</th><th>Points Earned</th><th>Attempts</th></tr></table>
<table><tbody>
<tr><td>${B}</td><td><button>Major Grades</button></td><td>${B}</td><td>92.50%</td><td>185.00 / 200.00</td><td>${B}</td></tr>
<tr><td>${B}</td><td><a>Topic 3 Unit Test</a></td><td>11/05/2026</td><td>94.00%</td><td>94.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><button>Minor Grades</button></td><td>${B}</td><td>96.88%</td><td>775.00 / 800.00</td><td>${B}</td></tr>
<tr><td><img alt="Missing"></td><td><a>HW #7</a></td><td>12/16/2026</td><td>0.00%</td><td>0.00 / 100.00</td><td><a>1</a></td></tr>
<tr><td>${B}</td><td><a>HW #8</a></td><td>12/17/2026</td><td></td><td>* / 100.00</td><td></td></tr>
</tbody></table></main>
<div role="dialog"><table><tr><td>Major Grades</td><td>60.00</td><td>60.00</td><td>92.50</td><td>92.50 X 60.00%</td><td>55.50</td></tr><tr><td>Minor Grades</td><td>40.00</td><td>40.00</td><td>96.88</td><td>x</td><td>38.75</td></tr></table></div>`;
console.log(JSON.stringify(run(rep, readProgressReport)));
console.log(JSON.stringify(run(rep, readWeights)));
