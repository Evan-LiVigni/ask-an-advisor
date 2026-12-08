/**
 * Pages in the exact shape Northeastern's Transfer Equivalency Database returns them
 * (TransferCreditEvaluatedStudent2.asp, captured December 2026), trimmed to a few schools and rows.
 *
 * Copied from the live site: the institution names and codes, the page markup, and these tables:
 * Bunker Hill ACC and ECO, CUNY Baruch ACC, Boston University CAS AH, and Advanced Placement AP.
 * Test data (marked "test row" below): the Bunker Hill MAT row (an equivalency that ended, to test
 * dates), Baruch FIN, Boston University CAS EC, AP CALC, the IB row, and all of "Example State University"
 * (rows that land in the sample audit's open requirements).
 */

export const INSTITUTIONS: ReadonlyArray<[string, string]> = [
  ['002477', 'A. T. Still University of Health Sciences'],
  ['900568', 'Advanced Placement (admitted FL2026 &amp; SP2027)'],
  ['002708', 'Barnard College'],
  ['002130', 'Boston University'],
  ['011210', 'Bunker Hill Community College'],
  ['002691', 'CUNY Borough of Manhattan Community College'],
  ['007273', 'CUNY Baruch College'],
  ['999001', 'Example State University'],
  ['002689', 'Hunter College'],
  ['F00000', 'International Baccalaureate (admitted FL2025 &amp; SP2026)'],
  ['002694', 'Kingsborough Community College (CUNY)'],
  ['008038', 'Middlesex Community College (Connecticut)'],
  ['009936', 'Middlesex Community College (Massachusetts)'],
  ['011930', 'Roxbury Community College'],
];

const SCRIPT = `<script language=Javascript>
function FormChange(field){
form = document.forms[0]
form.SiteEntered.value=field
if (field=="FICE" && form.tseg){
\tform.tseg.value=""
}
form.action=form.name+".asp"
form.submit()
}
</script>`;

const HEADER = (siteEntered: string) =>
  `\n\n<form name='TransferCreditEvaluatedStudent2' method='post' action='' Enctype=application/x-www-form-urlencoded>\n${SCRIPT}\n<div class='topline'></div><div class='wrapperFULL'>  <div><a href='http://wwww.admissions.neu.edu'><img src='images/admissionshead2.gif' alt='Northeastern University' border='0' usemap='#topmap'/><map name='topmap'></map></a></div></div><BR><TABLE WIDTH=620 BORDER=0 CELLPADDING=0 CELLSPACING=0><TR><TD align='center' style='color:black;FONT-WEIGHT: bold;font-size:14pt'><BR>Transfer Credit</TD></TR><TR><TD align='center' style='color:black;FONT-WEIGHT: bold;font-size:12pt'>Rules as of 12/6/2026 11:55:07 PM</TD></TR></Table><BR><input type='hidden' name='SiteEntered' value='${siteEntered}'><TABLE width=750><TR><TD>NU Path will be replacing the NU Core beginning Fall 2016. Students who matriculated prior to Fall 2016 should refer to the NU Core column for core designation information. Students matriculating Fall 2016 and forward should refer to the NUPath column. Click <a href='http://www.northeastern.edu/core/' target='_blank'>here</a> for more information about NU Path.</TD></TR></Table><BR>`;

const ficeSelect = (selected: string | null) =>
  `<select name='FICE' id='FICE' onChange='FormChange("FICE")'><option value=''></option>${INSTITUTIONS.map(([code, name]) => `<option value='${code}  '${code === selected ? ' selected' : ''}>${name}</option>`).join('')}</select>`;

const deptSelect = (depts: string[], selected: string | null) =>
  `<select name='tseg' id='tseg' onChange='FormChange("TSeg")'><option value=''></option>${depts.map((d) => `<option value='${d.padEnd(10)}'${d === selected ? ' selected' : ''}>${d.padEnd(10)}</option>`).join('')}</select>`;

const courseSelect = (courses: Array<[string, string]>) =>
  `<select name='TransferCourse' id='TransferCourse' onChange='FormChange()'><option value=''></option>${courses.map(([c, t]) => `<option value='${c}'>${c} - ${t}</option>`).join('')}</select>`;

const TABLE_HEAD = `<table border = 1><TR style='color:black;FONT-WEIGHT: bold'><TD>Transfer Course(s)</TD><TD>NEU Course(s)</TD><TD>Effective Dates</TD><TD>NU Core</TD><TD>NUPath</TD></TR>`;

const tr = (fice: string, c: string) => `<A href='javascript:callMyPopup("NUCourseTransferDescPopUp.ASP?FICE=${fice}&TRCourse=${c}","Transfer_Course_Description")'><B>${c}</B></A>`;
const nu = (code: string, title: string) => `<B><A href='javascript:callMyPopup("NUCourseDescPopUp.ASP?NUCourse=${code}","NU_Course_Description")'>${code} - ${title}</A></B>`;
const row = (cells: string[]) => `<TR style='color:black;'>${cells.map((c) => `<TD>${c}</TD>`).join('')}</TR>`;

export interface SchoolFixture {
  departments: string[];
  courses: Array<[string, string]>;
  tables: Record<string, string>;
}

export const SCHOOLS: Record<string, SchoolFixture> = {
  // Bunker Hill Community College: departments, courses and the ACC and ECO tables as listed live.
  '011210': {
    departments: ['ACC', 'BIO', 'CSC', 'ECO', 'ENG', 'MAT', 'PSY'],
    courses: [
      ['ACC101', 'Principles of Accounting I'],
      ['ACC102', 'Principles of Accounting 2'],
      ['ACC203', 'Personal Income Taxation'],
      ['ECO201', 'Macroeconomics'],
      ['ECO202', 'Microeconomics'],
      ['ENG111', 'College Writing I'],
      ['MAT181', 'Pre-Calculus'],
    ],
    tables: {
      ACC: [
        row([`${tr('011210', 'ACC101')}<I> and </I>${tr('011210', 'ACC102')}`, nu('ACCT1201', 'Financl Accounting &amp; Reporting'), 'Fall 2022 to the present', '', '']),
        row([tr('011210', 'ACC101'), '<B>ACCT1990 - Elective</B>', 'Fall 2022 to the present', '', '']),
        row([tr('011210', 'ACC102'), '<B>ACCT1990 - Elective</B>', 'Fall 2021 to the present', '', '']),
        row([tr('011210', 'ACC203'), `<B><A href='javascript:callMyPopup("NUCourseDescPopUp.ASP?NUCourse=NO&amp;#32;TRANSFER","NU_Course_Description")'>NO TRANSFER - </A></B>`, 'Full Summer 2015 to the present', '', '']),
      ].join(''),
      ECO: [
        row([tr('011210', 'ECO201'), nu('ECON1115', 'Principles of Macroeconomics'), 'Fall 2021 to the present', '<B>Social Sciences 1</B>', '<B> NUpath Analyzing/Using Data</B> and<BR><B> NUpath Societies/Institutions</B>']),
        row([tr('011210', 'ECO202'), nu('ECON1116', 'Principles of Microeconomics'), 'Fall 2021 to the present', '<B>Social Sciences 1</B>', '<B> NUpath Analyzing/Using Data</B> and<BR><B> NUpath Societies/Institutions</B>']),
      ].join(''),
      // test row
      MAT: [row([tr('011210', 'MAT181'), nu('MATH1120', 'Precalculus'), 'Spring 2016 to Fall 2020', '', '<B> NUpath Formal/Quant Reasoning</B>'])].join(''),
    },
  },
  // CUNY Baruch College: the ACC rows as listed live.
  '007273': {
    departments: ['ACC', 'ECO', 'FIN', 'MKT'],
    courses: [
      ['ACC 2101', 'Principles of Accounting'],
      ['ACC 2203', 'Introduction to Managerial Ac'],
      ['FIN 3000', 'Principles of Finance'],
    ],
    tables: {
      ACC: [row([tr('007273', 'ACC 2101'), nu('ACCT1201', 'Financl Accounting &amp; Reporting'), 'Full Summer 2015 to the present', '', '']), row([tr('007273', 'ACC 2203'), nu('ACCT2301', 'Managerial Accounting'), '.', '', ''])].join(''),
      // test row
      FIN: [row([tr('007273', 'FIN 3000'), nu('FINA2201', 'Financial Management'), '.', '', ''])].join(''),
    },
  },
  // Boston University: department codes with spaces, as listed live.
  '002130': {
    departments: ['CAS AH', 'CAS EC'],
    courses: [
      ['CAS AH111S', 'Introduction to Cultural Anth'],
      ['CAS EC101', 'Introductory Microeconomics'],
    ],
    tables: {
      'CAS AH': row([tr('002130', 'CAS AH111S'), nu('ANTH1101', 'Peoples and Cultures'), '.', '<B>Comparative Cultures</B> and<BR><B>Social Sciences 1</B>', '<B> NUpath Interpreting Culture</B>']),
      // test row
      'CAS EC': row([tr('002130', 'CAS EC101'), nu('ECON1116', 'Principles of Microeconomics'), '.', '', '<B> NUpath Analyzing/Using Data</B> and<BR><B> NUpath Societies/Institutions</B>']),
    },
  },
  // Advanced Placement: exam names instead of course codes; rows copied from the live AP table.
  '900568': {
    departments: ['AAA', 'AP', 'CALC'],
    courses: [
      ['AFRICAN AMER ST', ''],
      ['AURAL SUBSCR', 'Music Theory: Aural Subscore'],
      ['BIOLOGY', 'AP Biology Exam'],
      ['CALCULUS AB', 'Calculus AB AP Exam'],
      ['CALCULUS BC', 'AP Calculus BC Exam'],
      ['ECON-MIC', 'AP Microeconomics Course Description'],
      ['WORLD HIST: MOD', 'AP World History: Modern'],
      ['WORLD HISTORY', 'AP World History'],
    ],
    tables: {
      AAA: '',
      AP: [
        row(['<B>AFRICAN AMER ST</B>', nu('AFAM1101', 'Intro African American Studies'), '.', '<B>Comparative Cultures</B> and<BR><B>Social Sciences 1</B>', '<B> NUpath Difference/Diversity</B>']),
        row([tr('900568', 'AURAL SUBSCR'), `<B><A href='javascript:callMyPopup("NUCourseDescPopUp.ASP?NUCourse=NO&amp;#32;AP&amp;#32;CREDIT","NU_Course_Description")'>NO AP CREDIT - </A></B>`, '.', '', '']),
        row([
          tr('900568', 'BIOLOGY'),
          `${nu('BIOL1111', 'General Biology 1')}<BR><I> and </I><BR>${nu('BIOL1112', 'Lab for BIOL 1111')}<BR><I> and </I><BR>${nu('BIOL1113', 'General Biology 2')}<BR><I> and </I><BR>${nu('BIOL1114', 'Lab for BIOL 1113')}`,
          '.',
          '<B>Science/Technology 1</B>',
          '<B> NUpath Analyzing/Using Data</B> and<BR><B> NUpath Natural/Designed World</B>',
        ]),
        row([tr('900568', 'ECON-MIC'), nu('ECON1116', 'Principles of Microeconomics'), '.', '<B>Social Sciences 1</B>', '<B> NUpath Analyzing/Using Data</B> and<BR><B> NUpath Societies/Institutions</B>']),
        row([`<I>Any 1 of the following:</I><BR>${tr('900568', 'WORLD HIST: MOD')}<BR>${tr('900568', 'WORLD HISTORY')}`, '<B>HIST1990 - Elective</B>', '.', '', '']),
      ].join(''),
      // test row
      // CALCULUS AB is a test row. The BC rows are copied from the live AP table, which lists the same
      // four-exam combination twice in a different order.
      CALC: [
        row([tr('900568', 'CALCULUS AB'), nu('MATH1241', 'Calculus 1'), '.', '', '<B> NUpath Formal/Quant Reasoning</B>']),
        row([`${tr('900568', 'CALCULUS BC')}<I> and </I>${tr('900568', 'CALCAB SUBGRADE')}<I> and </I>${tr('900568', 'CALCAB SUBSCORE')}<I> and </I>${tr('900568', 'CALCULUS AB')}`, `${nu('MATH1341', 'Calculus 1 for Sci/Engr')}<BR><I> and </I><BR>${nu('MATH1342', 'Calculus 2 for Sci/Engr')}`, '.', '', '<B> NUpath Formal/Quant Reasoning</B>']),
        row([`${tr('900568', 'CALCULUS AB')}<I> and </I>${tr('900568', 'CALCULUS BC')}<I> and </I>${tr('900568', 'CALCAB SUBGRADE')}<I> and </I>${tr('900568', 'CALCAB SUBSCORE')}`, `${nu('MATH1341', 'Calculus 1 for Sci/Engr')}<BR><I> and </I><BR>${nu('MATH1342', 'Calculus 2 for Sci/Engr')}`, '.', '', '<B> NUpath Formal/Quant Reasoning</B>']),
        row([tr('900568', 'CALCULUS BC'), `${nu('MATH1341', 'Calculus 1 for Sci/Engr')}<BR><I> and </I><BR>${nu('MATH1342', 'Calculus 2 for Sci/Engr')}`, '.', '', '<B> NUpath Formal/Quant Reasoning</B>']),
      ].join(''),
    },
  },
  // International Baccalaureate: the departments are the live ones (FORLANG, IB); the row is a test row.
  F00000: {
    departments: ['FORLANG', 'IB'],
    courses: [['BIOLOGY', '']],
    tables: {
      FORLANG: '',
      // test row
      IB: row([tr('F00000', 'BIOLOGY'), `${nu('BIOL1111', 'General Biology 1')}<BR><I> and </I><BR>${nu('BIOL1112', 'Lab for BIOL 1111')}`, '.', '', '<B> NUpath Natural/Designed World</B>']),
    },
  },
  // Test data only: rows that land in the sample audit's open Finance electives and NUpath ER.
  '999001': {
    departments: ['FIN', 'PHI'],
    courses: [
      ['FIN 410', 'Fixed Income Securities'],
      ['PHI 220', 'Business Ethics'],
    ],
    tables: {
      FIN: row([tr('999001', 'FIN 410'), nu('FINA4340', 'Fixed Income Securities'), 'Fall 2020 to the present', '', '']),
      PHI: row([tr('999001', 'PHI 220'), nu('PHIL1145', 'Technology and Human Values'), 'Fall 2020 to the present', '', '<B> NUpath Ethical Reasoning</B>']),
    },
  },
};

/** The landing search page: just the Institution list. */
export function institutionsPage(): string {
  return `${HEADER('True')}<TABLE><TR><TD>Institution:</TD><TD>${ficeSelect(null)}</TD></TR></TABLE>`;
}

/** A school chosen: Department and Course lists, no table yet. */
export function schoolPage(code: string): string {
  const s = SCHOOLS[code] ?? { departments: [], courses: [], tables: {} };
  return `${HEADER('FICE')}<TABLE><TR><TD>Institution:</TD><TD>${ficeSelect(code)}</TD></TR><TR><TD>Department:</TD><TD>${deptSelect(s.departments, null)}</TD></TR><TR><TD>Course:</TD><TD>${courseSelect(s.courses)}</TD></TR></TABLE>`;
}

/** A department chosen: the lists plus the results table. */
export function departmentPage(code: string, dept: string): string {
  const s = SCHOOLS[code] ?? { departments: [], courses: [], tables: {} };
  const inDept = s.courses.filter(([c]) => c.replace(/\s/g, '').startsWith(dept.replace(/\s/g, '')));
  const body = s.tables[dept];
  const table = body === undefined ? '' : `${TABLE_HEAD}${body}</table>`;
  return `${HEADER('TSeg')}<TABLE><TR><TD>Institution:</TD><TD>${ficeSelect(code)}</TD></TR><TR><TD>Department:</TD><TD>${deptSelect(s.departments, dept)}</TD></TR><TR><TD>Course:</TD><TD>${courseSelect(inDept)}</TD></TR></TABLE>${table}`;
}

export const REJECTED_PAGE = '<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.<br><br>Your support ID is: 12893800261394071104<br><br><a href=\'javascript:history.back();\'>[Go Back]</a></body></html>';

/** A stand-in for the live site: answers form posts from the fixtures and records every request. */
export function fakeTransferSite(opts: { reject?: boolean; down?: boolean } = {}) {
  const requests: Array<Record<string, string>> = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown; headers?: Record<string, string> }) => {
    if (opts.down) throw new Error('getaddrinfo ENOTFOUND ugadmissions.northeastern.edu');
    const fields = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    requests.push(fields);
    if (opts.reject) return new Response(REJECTED_PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } });
    const html =
      fields.SiteEntered === 'True'
        ? institutionsPage()
        : fields.SiteEntered === 'FICE'
          ? schoolPage(fields.FICE)
          : fields.SiteEntered === 'TSeg'
            ? departmentPage(fields.FICE, fields.tseg)
            : institutionsPage();
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'TS01abc=xyz; Path=/' } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}
