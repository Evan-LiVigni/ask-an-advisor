/**
 * Course data from the Northeastern University Academic Catalog, 2026–2027 edition
 * (catalog.northeastern.edu/course-descriptions/), retrieved 2026-12-01. Titles, hours,
 * prerequisite text and NUpath attributes are copied as published; descriptions are omitted.
 *
 * Coverage: undergraduate FINA and MKTG courses (prerequisites included), plus a few courses
 * whose NUpath attributes are published in catalog plans of study (prerequisitesKnown: false).
 * Every other course returns NO_DATA from check_course_prerequisites. Add subjects with
 *   npm run import:catalog -- ACCT MGSC STRT
 * which writes catalog-data/imported-<subject>.json (loaded on server start).
 */
import type { NUpathCode } from '@/shared/types/audit';

export interface CatalogCourseRecord {
  code: string;
  title: string;
  /** Semester hours as printed: "4", "1", "1-4", "3,4". */
  hours: string;
  /** Prerequisite text exactly as printed after "Prerequisite(s):"; null when none is printed. */
  prerequisites: string | null;
  /** False when only the NUpath attributes of this course were loaded. */
  prerequisitesKnown?: boolean;
  nupath?: NUpathCode[];
  notes?: string[];
  source: string;
}

const D = 'with a minimum grade of D-';
const FINA_SRC = 'https://catalog.northeastern.edu/course-descriptions/fina/';
const MKTG_SRC = 'https://catalog.northeastern.edu/course-descriptions/mktg/';
const PLAN_SRC = 'catalog plans of study (NUpath attributes only)';

const FIN_FOUNDATION = `FINA 2201 ${D} or FINA 2202 ${D} or FINA 2209 ${D} or IE 4512 ${D}`;
const CORP_OR_INV = `FINA 3301 ${D} or FINA 3303 ${D}`;
const INV_OR_CORP = `FINA 3303 ${D} or FINA 3301 ${D}`;
const QUANT_1CR = (third: string) => `CS 2000 ${D} or CS 2100 ${D} or ${third} ${D} or FINA 4335 ${D} ; (FINA 3301 ${D} or FINA 3303 ${D} )`;
const PROGRAMMING_4340 = `CS 2000 ${D} or CS 2100 ${D} or CS 2500 ${D} or DS 2000 ${D} or DS 2500 ${D} or EECE 2560 ${D} `;
const PROGRAMMING_4350 = `CS 2000 ${D} or CS 2100 ${D} or CS 2500 ${D} or DS 2500 ${D} or EECE 2560 ${D} or DS 2000 ${D} `;
const OR_COMPUTATIONAL = `or (FINA 4335 ${D} or FINA 4380 ${D} )`;
const MKTG_INTRO = `MKTG 2201 ${D} or BUSM 210M ${D} or MKTG 2202 ${D} or MKTG 2209 ${D}`;
const MKTG_INTRO_SHORT = `MKTG 2201 ${D} or BUSM 210M ${D} or MKTG 2209 ${D}`;

const fina = (code: string, title: string, prerequisites: string | null, extra: Partial<CatalogCourseRecord> = {}): CatalogCourseRecord => ({
  code: `FINA ${code}`, title, hours: '4', prerequisites, source: FINA_SRC, ...extra,
});
const mktg = (code: string, title: string, prerequisites: string | null, extra: Partial<CatalogCourseRecord> = {}): CatalogCourseRecord => ({
  code: `MKTG ${code}`, title, hours: '4', prerequisites, source: MKTG_SRC, ...extra,
});
const attributesOnly = (code: string, title: string, nupath: NUpathCode[]): CatalogCourseRecord => ({
  code, title, hours: '4', prerequisites: null, prerequisitesKnown: false, nupath, source: PLAN_SRC,
});

export const BASE_CATALOG: { edition: string; retrieved: string; source: string; courses: CatalogCourseRecord[] } = {
  edition: '2026–2027',
  retrieved: '2026-12-01',
  source: 'Northeastern University Academic Catalog 2026–2027, course descriptions (FINA, MKTG)',
  courses: [
    fina('1209', 'Personal Finance', null),
    fina('2201', 'Financial Management', `ACCT 1201 ${D} or ACCT 1209 ${D} or ACCT 1202 ${D}`),
    fina('2209', 'Financial Management', `ACCT 1201 ${D} or ACCT 1209 ${D} or ACCT 1202 ${D}`, {
      notes: ['Does not count as credit for business majors; counts as FINA 2201 for business minors only.'],
    }),
    fina('2720', 'Sustainability in the Business Environment', null),
    fina('2730', 'Fintech and Financial Innovation', `FINA 2201 ${D} or FINA 2209 ${D} or FINA 2202 ${D} or IE 4512 ${D}`),
    fina('3301', 'Corporate Finance', `(${FIN_FOUNDATION} )`),
    fina('3303', 'Investments', FIN_FOUNDATION),
    fina('3305', 'Real Estate Principles', FIN_FOUNDATION),
    fina('3401', 'Responsible Investing', FIN_FOUNDATION),
    fina('4101', 'Risk Arbitrage', QUANT_1CR('DS 2000'), { hours: '1' }),
    fina('4102', 'Futures Market Trading Strategies', QUANT_1CR('DS 2000'), { hours: '1' }),
    fina('4103', 'Low-Volatility Equity Portfolios', QUANT_1CR('DS 2500'), { hours: '1' }),
    fina('4104', 'Risk Parity Investing', QUANT_1CR('DS 2000'), { hours: '1' }),
    fina('4219', 'Portfolio Management', `FINA 3303 ${D}`),
    fina('4220', 'Behavioral Finance', CORP_OR_INV),
    fina('4310', 'Working Capital Management', FIN_FOUNDATION),
    fina('4320', 'International Financial Management', FIN_FOUNDATION),
    fina('4330', 'Emerging Financial Markets', CORP_OR_INV),
    fina('4335', 'Computational Methods and Their Applications in Finance', `FINA 3301 (may be taken concurrently) ${D} or FINA 3303 (may be taken concurrently) ${D}`),
    fina('4340', 'Blockchain Applications in Finance', `((${PROGRAMMING_4340}); (FINA 3301 ${D} or FINA 3303 ${D} )) ${OR_COMPUTATIONAL}`),
    fina('4350', 'Applied Financial Econometrics and Data Modeling', `((${PROGRAMMING_4350}); (FINA 3301 ${D} or FINA 3303 ${D} )) ${OR_COMPUTATIONAL}`),
    fina('4370', 'Financial Modeling', CORP_OR_INV),
    fina('4390', 'Machine Learning in Finance', `((${PROGRAMMING_4350}); (FINA 3301 ${D} or FINA 3303 ${D} )) ${OR_COMPUTATIONAL}`),
    fina('4410', 'Valuation and Value Creation', FIN_FOUNDATION),
    fina('4412', 'Personal Financial Planning', FIN_FOUNDATION),
    fina('4420', 'Mergers and Acquisitions', CORP_OR_INV),
    fina('4460', 'Algorithmic and Robo-Trading', `((FINA 3301 ${D} or FINA 3303 ${D} ); (DS 2000 ${D} ; DS 2001 ${D} )) ${OR_COMPUTATIONAL}`),
    fina('4512', 'Financial Risk Management', INV_OR_CORP),
    fina('4514', 'Investment Banking', INV_OR_CORP),
    fina('4516', 'Real Estate Finance', INV_OR_CORP),
    fina('4524', 'Credit Analysis', CORP_OR_INV),
    fina('4526', 'Core Topics in Alternative Investments', INV_OR_CORP),
    fina('4602', 'Turnaround Management', FIN_FOUNDATION),
    fina('4604', 'Fixed-Income Securities', INV_OR_CORP),
    fina('4605', 'Fintech Experiential Project', `FINA 4340 ${D} or FINA 4350 ${D} or FINA 4390 ${D}`, {
      notes: ['Registration is contingent on a research proposal and approval by a supervising instructor.'],
    }),
    fina('4610', 'Entrepreneurial Finance and Private Equity', FIN_FOUNDATION),
    fina('4983', 'Special Topics in Finance', CORP_OR_INV),

    mktg('2201', 'Introduction to Marketing', null),
    mktg('2209', 'Introduction to Marketing', null, { notes: ['Does not count as credit for business majors; counts as MKTG 2201 for business minors only.'] }),
    mktg('2301', 'Marketing and Society', null, { nupath: ['SI'] }),
    mktg('2601', 'Programming with Consumer Data', null),
    mktg('2602', 'Quantitative Analysis of Consumer Data', null),
    mktg('2720', 'Enabling Technologies for Consumer Engagement', null),
    mktg('2801', 'Fashion Marketing and Branding', null),
    mktg('3301', 'Marketing Management', `(${MKTG_INTRO} )`),
    mktg(
      '3401',
      'Marketing Research',
      `(${MKTG_INTRO} ); (MGSC 1201 ${D} or MGSC 2301 ${D} or BUSM 224M ${D} or MATH 2280 ${D} or ECON 2350 ${D} or BUSM 22EM ${D} or MATH 3081 ${D} or POLS 2400 ${D} or IS 3500 ${D} or PSYC 2320 ${D} or PHTH 2210 ${D} or IE 3412 ${D} )`,
    ),
    mktg(
      '3402',
      'Gaining Insights from Consumer Data',
      `((CS 2000 ${D} or CIS 200M ${D} or CS 2100 ${D} or CIS 201M ${D} or CS 2500 ${D} or DS 2000 ${D} or DS 2500 ${D} or MKTG 2601 ${D} )); MKTG 2602 ${D}`,
    ),
    mktg('3501', 'Marketing Analytics', `MKTG 3401 (may be taken concurrently) ${D} or MKTG 3402 ${D}`),
    mktg('3601', 'Foundations of Product Management', `CS 2100 ${D} or CIS 201M ${D} or MATH 2280 ${D} or MATH 3081 ${D} or MGSC 2301 ${D} or BUSM 224M ${D}`),
    mktg('3720', 'Brand Management', null),
    mktg('3801', 'Entertainment and Experience Marketing', `MKTG 2201 ${D} or MKTG 2209 ${D}`),
    mktg('3945', 'Experiential B2B Marketing and Innovation: Industry Challenge in the Context of a Global Enterprise', MKTG_INTRO_SHORT, { nupath: ['EX'] }),
    mktg('4120', 'Undergraduate Research Practicum in Marketing', null),
    mktg('4220', 'Marketing in Asia', null),
    mktg('4420', 'Sales Management', MKTG_INTRO_SHORT),
    mktg('4502', 'Managing Customer Engagement in a Service World', MKTG_INTRO),
    mktg('4504', 'Advertising and Brand Promotion', MKTG_INTRO),
    mktg('4506', 'Consumer Behavior', MKTG_INTRO),
    mktg('4508', 'Digital Marketing', MKTG_INTRO),
    mktg('4510', 'New Product Development', `MKTG 2602 ${D} or MKTG 3401 (may be taken concurrently) ${D}`),
    mktg('4512', 'International Marketing', MKTG_INTRO),
    mktg('4604', 'Creating Business Value with Data and AI Technologies', null),
    mktg('4605', 'Demand Generation and Growth Marketing', `CS 3250 (may be taken concurrently) ${D} or MKTG 3401 ${D} or MKTG 3402 ${D}`),
    mktg('4606', 'Digital, Analytics, Technology, and Automation Research Practicum', null),
    mktg('4720', 'Understanding the Platform Economy', null),
    mktg('4983', 'Special Topics in Marketing', null),

    attributesOnly('PSYC 1101', 'Foundations of Psychology', ['ND', 'SI']),
    attributesOnly('ARTH 1110', 'Global Art and Design History: Ancient to Medieval', ['IC', 'SI']),
    attributesOnly('ARCH 1310', 'Buildings and Cities, A Global History', ['DD', 'IC']),
    attributesOnly('THTR 1120', 'Acting 1', ['EI']),
    attributesOnly('PHTH 2300', '', ['DD', 'EI']),
    attributesOnly('PHTH 2210', '', ['AD', 'FQ']),
    attributesOnly('MATH 1341', 'Calculus 1 for Science and Engineering', ['FQ']),
    attributesOnly('MATH 1342', 'Calculus 2 for Science and Engineering', ['FQ']),
    attributesOnly('ENGW 1111', 'First-Year Writing', ['WF']),
    attributesOnly('ENGW 3315', 'Interdisciplinary Advanced Writing in the Disciplines', ['WD']),
  ],
};
