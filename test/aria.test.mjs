import assert from 'node:assert/strict';
import { parseGrades, parseReport, parseWeights, parseAttendance, parseHistory, parseMessages, tableShape } from '../aria.js';
import { summary, classify, apiOf, ScrapeError } from '../scraper.js';
// Real snapshot shapes copied from the Plano Skyward pages (with [ref] markers, as the cloud browser printed them)
const grid = `- main [ref=a]:
  - region "Student Sections" [ref=b]:
    - table [ref=c]:
      - rowgroup [ref=d]:
        - row "Class Missing Assignments NW1 NW2 SE1 S1 NW3 NW4 SE2 S2 FIN" [ref=e]:
          - columnheader "Class" [ref=f]:
            - button "Class, sortable" [ref=g]
          - columnheader "Missing Assignments" [ref=h]
          - columnheader "NW1" [ref=i]
          - columnheader "NW2 Current grading period" [ref=j]
          - columnheader "SE1" [ref=k]
          - columnheader "S1"
          - columnheader "NW3"
          - columnheader "NW4"
          - columnheader "SE2"
          - columnheader "S2"
          - columnheader "FIN"
    - table [ref=p2e01376]:
      - rowgroup [ref=p2e01377]:
        - row "ALGEBRA II H Period 1 - Year Blank 91 95 75 90 Blank Blank Blank Blank 90" [ref=p2e01378]:
          - cell "ALGEBRA II H Period 1 - Year" [ref=p2e01379]:
            - button "ALGEBRA II H Period 1 - Year" [ref=p2e01381]:
              - generic [ref=p2e01382]: ALGEBRA II H
              - generic [ref=p2e01383]: Period 1 - Year
          - cell "Blank" [ref=p2e01384]:
            - generic [ref=p2e01385]: Blank
          - cell "91" [ref=p2e01386]:
            - link "91" [ref=p2e01388]:
              - /url: javascript:void(0)
          - cell "95" [ref=p2e01389]:
            - link "95" [ref=p2e01391]
          - cell "75":
            - link "75"
          - cell "90":
            - link "90"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "90":
            - link "90"
        - row "ADVISORY 10 Period 5 - Year Blank Blank Blank Blank Blank Blank Blank Blank Blank Blank":
          - cell "ADVISORY 10 Period 5 - Year":
            - button "ADVISORY 10 Period 5 - Year"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
          - cell "Blank"
    - table [ref=p2e01673]:
      - rowgroup [ref=p2e01674]:
        - row [ref=p2e01675]:
          - cell [ref=p2e01676]:
            - button [ref=p2e01678] [cursor=pointer]:
              - generic [ref=p2e01679]: ALGEBRA II H
              - generic [ref=p2e01680]: Period 1 - Year`;
const g = parseGrades(grid);
console.log(g.heads.join(','));
g.rows.forEach(r => console.log(r.name, '|', r.sub, '|', Object.entries(r.vals).filter(([k,v])=>v.text).map(([k,v])=>k+'='+v.text+(v.link?'*':'')+'@'+v.idx).join(' ')));
const rep = `- main [ref=p3e01817]:
  - generic [ref=p3e01820]:
    - generic [ref=p3e01821]:
      - generic [ref=p3e01822]:
        - generic [ref=p3e01823]:
          - generic [ref=p3e01824]: ALGEBRA II H
          - link "M Maghazy" [ref=p3e01826]:
            - /url: javascript:void(0)
          - generic [ref=p3e01827]: Period 1 - Year
        - generic [ref=p3e01828]:
          - generic [ref=p3e01829]: NW2
          - generic [ref=p3e01830]: 10/19/2026-12/18/2026
        - generic [ref=p3e01831]:
          - generic [ref=p3e01832]:
            - generic [ref=p3e01833]: "95"
            - button "View Grade Information" [ref=p3e01834]
          - generic [ref=p3e01835]: 94.85 %
      - button "View Calculation Details" [ref=p3e01838]:
        - generic [ref=p3e01839] [cursor=pointer]: Calculations
    - generic [ref=p3e01848]:
      - table [ref=p3e01851]:
        - rowgroup [ref=p3e01852]:
          - row "Description Due Date Score Points Earned Attempts" [ref=p3e01853]:
            - columnheader [ref=p3e01854]
            - columnheader "Description" [ref=p3e01859]
      - table [ref=p3e01887]:
        - rowgroup [ref=p3e01888]:
          - row "Blank Major Grades Blank 92.50% 185.00 / 200.00 Blank" [ref=p3e01889]:
            - cell "Blank" [ref=p3e01890]
            - cell "Major Grades" [ref=p3e01892]:
              - button "Major Grades" [ref=p3e01894]
            - cell "Blank" [ref=p3e01895]
            - cell "92.50%" [ref=p3e01897]
            - cell "185.00 / 200.00" [ref=p3e01899]
            - cell "Blank" [ref=p3e01901]
          - row "Blank Topic 3 Unit Test 11/05/2026 94.00% 94.00 / 100.00 1" [ref=p3e01903]:
            - cell "Blank" [ref=p3e01904]
            - cell "Topic 3 Unit Test" [ref=p3e01905]:
              - link "Topic 3 Unit Test" [ref=p3e01907]
            - cell "11/05/2026" [ref=p3e01908]
            - cell "94.00%" [ref=p3e01910]
            - cell "94.00 / 100.00" [ref=p3e01912]
            - cell "1" [ref=p3e01914]:
              - link "1" [ref=p3e01916]
          - row "Blank Minor Grades Blank 96.88% 775.00 / 800.00 Blank":
            - cell "Blank"
            - cell "Minor Grades":
              - button "Minor Grades"
            - cell "Blank"
            - cell "96.88%"
            - cell "775.00 / 800.00"
            - cell "Blank"
          - 'row "Blank HW #1 10/23/2026 100.00% 100.00 / 100.00 1" [ref=p3e01945]':
            - cell "Blank"
            - 'cell "HW #1" [ref=p3e01947]':
              - 'link "HW #1" [ref=p3e01949]'
            - cell "10/23/2026"
            - cell "100.00%"
            - cell "100.00 / 100.00"
            - cell "1":
              - link "1"`;
console.log(JSON.stringify(parseReport(rep)));
console.log(JSON.stringify(parseWeights(`- dialog "Calculations":
  - table:
    - rowgroup:
      - row "Major Grades 60.00 60.00 92.50 92.50 X 60.00% 55.50":
        - cell "Major Grades"
        - cell "60.00"
        - cell "60.00"
        - cell "92.50"
      - row "Minor Grades 40.00 40.00 96.88":
        - cell "Minor Grades"
        - cell "40.00"
        - cell "40.00"`)));

// ---- Checks: any failure throws and the script exits non-zero ----
assert.deepEqual(g.heads, ['Class', 'Missing', 'NW1', 'NW2', 'SE1', 'S1', 'NW3', 'NW4', 'SE2', 'S2', 'FIN']);
assert.equal(g.rows.length, 2, 'two classes, the repeated ALGEBRA row is skipped');
assert.deepEqual([g.rows[0].name, g.rows[0].sub], ['ALGEBRA II H', 'Period 1 - Year']);
assert.deepEqual(Object.fromEntries(Object.entries(g.rows[0].vals).filter(([, v]) => v.text).map(([k, v]) => [k, [v.text, v.link, v.idx]])),
  { NW1: ['91', true, 2], NW2: ['95', true, 3], SE1: ['75', true, 4], S1: ['90', true, 5], FIN: ['90', true, 10] });
assert.equal(Object.values(g.rows[1].vals).filter(v => v.text).length, 0, 'ADVISORY has no grades');

const r = parseReport(rep);
assert.deepEqual([r.teacher, r.pct, r.start, r.end], ['M Maghazy', 94.85, '10/19/2026', '12/18/2026']);
// Shown on the grades page itself, the report box starts with a Close link: not the teacher.
assert.equal(parseReport('- link "Close"\n' + rep).teacher, 'M Maghazy', 'Close link is not the teacher');
assert.deepEqual(r.cats.map(c => [c.name, c.pct, c.e, c.p]), [['Major Grades', 92.5, 185, 200], ['Minor Grades', 96.88, 775, 800]]);
assert.deepEqual(r.asg.map(a => [a.n, a.d, a.cat, a.pct, a.e, a.p]), [['Topic 3 Unit Test', '11/05/2026', 'Major Grades', 94, 94, 100], ['HW #1', '10/23/2026', 'Minor Grades', 100, 100, 100]]);

assert.deepEqual(parseWeights(`- dialog "Calculations":
  - table:
    - row "Major Grades 60.00":
      - cell "Major Grades"
      - cell "60.00"
    - row "Minor Grades 40.00":
      - cell "Minor Grades"
      - cell "40.00"`), [{ name: 'Major Grades', weight: 60 }, { name: 'Minor Grades', weight: 40 }]);

// Failure diagnostics: role counts and column headers only, never class names, teachers or scores.
for (const text of [grid, rep]) {
  const d = JSON.stringify(summary(text));
  for (const secret of ['ALGEBRA', 'ADVISORY', 'Maghazy', 'Unit Test', 'HW #1', '94.85', '185.00', '"91"']) assert.ok(!d.includes(secret), 'diag leaks ' + secret + ': ' + d);
}
const dg = summary(grid);
assert.deepEqual(dg.columnheaders.slice(0, 4), ['Class', 'Missing Assignments', 'NW1', 'NW2 Current grading period']);
assert.equal(dg.roles.row, 4);

// Error sorting and the messages a student sees.
assert.equal(classify(Object.assign(new Error('locator.click: Timeout 45000ms exceeded.'), { name: 'TimeoutError' })), 'timeout');
assert.equal(classify(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at https://example.test/')), 'network');
assert.equal(classify(new Error('page.waitForURL: Target page, context or browser has been closed')), 'closed');
assert.equal(apiOf(new Error("locator.click: Timeout 45000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: /ALGEBRA II H/ })")), 'locator.click');
assert.equal(new ScrapeError('skyward', 'timeout').message, 'Couldn’t open Skyward: the page took too long to load. Try again in a minute.');
assert.match(new ScrapeError('grades', 'layout').message, /^Couldn’t read your grades: the page looked different than expected\./);
assert.equal(new ScrapeError('nonsense', 'nonsense').stage, 'start');
// Attendance: a rowspan date cell appears only in its first row; later rows borrow it.
const attSnap = `- main:
  - heading "Attendance" [level=1]
  - table:
    - rowgroup:
      - row "Date Period Class Code Description":
        - columnheader "Date"
        - columnheader "Period"
        - columnheader "Class"
        - columnheader "Code"
        - columnheader "Description"
    - rowgroup:
      - row "Tue 12/01/2026 1 ALGEBRA II H PN Parent Note - Ill":
        - cell "Tue 12/01/2026"
        - cell "1"
        - cell "ALGEBRA II H"
        - cell "PN"
        - cell "Parent Note - Ill"
      - row "6 WORLD HISTORY AP PN Parent Note - Ill":
        - cell "6"
        - cell "WORLD HISTORY AP"
        - cell "PN"
        - cell "Parent Note - Ill"
      - row "Tue 11/10/2026 1 ALGEBRA II H T Tardy":
        - cell "Tue 11/10/2026"
        - cell "1"
        - cell "ALGEBRA II H"
        - cell "T"
        - cell "Tardy"`;
const att = parseAttendance(attSnap);
assert.deepEqual(att.heads, ['Date', 'Period', 'Class', 'Code', 'Description']);
assert.equal(att.rows.length, 3);
assert.deepEqual(att.rows[1], ['Tue 12/01/2026', '6', 'WORLD HISTORY AP', 'PN', 'Parent Note - Ill']);
assert.equal(att.rows[2][4], 'Tardy');
assert.equal(parseAttendance('- main:\n  - paragraph: No attendance records found.').empty, true);
assert.equal(parseAttendance('- main:\n  - paragraph: Loading').empty, false);
const da = JSON.stringify(summary(attSnap));
for (const secret of ['ALGEBRA', 'Parent Note', '12/01']) assert.ok(!da.includes(secret), 'attendance diag leaks ' + secret);
// Academic history: one table per school year under a heading; the year comes from the heading.
const histSnap = `- main:
  - heading "Academic History" [level=1]
  - heading "2025-2026 Grade 9" [level=2]
  - table:
    - rowgroup:
      - row "Course S1 S2 Credits":
        - columnheader "Course"
        - columnheader "S1"
        - columnheader "S2"
        - columnheader "Credits"
    - rowgroup:
      - row "ENGLISH 1 H 94 96 1.0":
        - cell "ENGLISH 1 H"
        - cell "94"
        - cell "96"
        - cell "1.0"
      - row "GEOMETRY H 91 89 1.0":
        - cell "GEOMETRY H"
        - cell "91"
        - cell "89"
        - cell "1.0"
  - heading "2024-2025 Grade 8" [level=2]
  - table:
    - rowgroup:
      - row "Course S1 S2 Credits":
        - columnheader "Course"
        - columnheader "S1"
        - columnheader "S2"
        - columnheader "Credits"
    - rowgroup:
      - row "ALGEBRA 1 H 97 95 1.0":
        - cell "ALGEBRA 1 H"
        - cell "97"
        - cell "95"
        - cell "1.0"`;
const hist = parseHistory(histSnap);
assert.deepEqual(hist.years.map(y => [y.year, y.title, y.rows.length]), [['2025-2026', '2025-2026 Grade 9', 2], ['2024-2025', '2024-2025 Grade 8', 1]]);
assert.deepEqual(hist.years[0].heads, ['Course', 'S1', 'S2', 'Credits']);
assert.deepEqual(hist.years[0].rows[1], ['GEOMETRY H', '91', '89', '1.0']);
// A single table with a Year column splits by row; a short year like 2023-24 is widened.
const hy = parseHistory('- table:\n  - row "Year Course Grade":\n    - columnheader "Year"\n    - columnheader "Course"\n    - columnheader "Grade"\n  - row "2023-24 SPANISH 1 90":\n    - cell "2023-24"\n    - cell "SPANISH 1"\n    - cell "90"');
assert.deepEqual(hy.years.map(y => [y.year, y.rows.length]), [['2023-2024', 1]]);
assert.equal(parseHistory('- main:\n  - paragraph: No academic history found.').empty, true);
// Messages: a From/Subject/Date table.
const msgSnap = `- main:
  - heading "Messages" [level=1]
  - table:
    - row "From Subject Date Message":
      - columnheader "From"
      - columnheader "Subject"
      - columnheader "Date"
      - columnheader "Message"
    - row "M Teacher0 Unit 4 test moved 12/15/2026 Bring a calculator.":
      - cell "M Teacher0"
      - cell "Unit 4 test moved"
      - cell "12/15/2026"
      - cell "Bring a calculator."`;
const msg = parseMessages(msgSnap);
assert.deepEqual(msg.heads, ['From', 'Subject', 'Date', 'Message']);
assert.deepEqual(msg.rows, [['M Teacher0', 'Unit 4 test moved', '12/15/2026', 'Bring a calculator.']]);
assert.deepEqual(parseMessages('- list:\n  - listitem: Ms Lee 12/03/2026 Field trip forms due').rows, [['Ms Lee 12/03/2026 Field trip forms due']]);
assert.equal(parseMessages('- main:\n  - paragraph: You have no messages.').empty, true);
const dm = JSON.stringify(summary(msgSnap)) + JSON.stringify(summary(histSnap));
for (const secret of ['Teacher0', 'calculator', 'ENGLISH', 'GEOMETRY', '2025-2026 Grade 9']) assert.ok(!dm.includes(secret), 'extras diag leaks ' + secret);
// Qmlativ-style message list: a one-column table, one message per row.
const oneCol = `- table:
  - rowgroup:
    - row "Inbox":
      - cell "Inbox"
    - row "M Teacher0 Unit 4 test moved 12/15/2026 Bring a calculator.":
      - cell "M Teacher0 Unit 4 test moved 12/15/2026 Bring a calculator.":
        - button "Open"
    - row "W Teacher2 DBQ feedback Dec 2 Comments are posted.":
      - cell "W Teacher2 DBQ feedback Dec 2 Comments are posted."`;
const oc = parseMessages(oneCol);
assert.deepEqual(oc.heads, ['Message']);
assert.equal(oc.rows.length, 2);
assert.ok(oc.rows[0][0].includes('Unit 4 test moved'));
const sh = tableShape(oneCol);
assert.deepEqual(sh.map(r => [r.c, r.d, r.b]), [[1, 0, 0], [1, 1, 1], [1, 1, 0]]);
for (const secret of ['Teacher0', 'calculator', 'DBQ']) assert.ok(!JSON.stringify(sh).includes(secret), 'table shape leaks ' + secret);
assert.ok(!('n' in tableShape(oneCol, false)[0]), 'grid shape keeps text lengths');
console.log('aria tests passed');
