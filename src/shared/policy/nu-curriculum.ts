/**
 * Northeastern University curriculum & policy knowledge base.
 *
 * Each rule below was checked against the Northeastern Undergraduate Catalog
 * (catalog.northeastern.edu) and the myPAWS degree-audit legend on 2026-12-01.
 * `basis` records where a rule comes from so maintainers know what to re-verify each
 * catalog year:
 *   CATALOG       – stated in the Undergraduate Catalog
 *   DARS_LEGEND   – stated in Northeastern's myPAWS audit help/legend
 *   PROJECT_BRIEF – this app's configuration or a general practice from the project brief
 *
 * The advisor model must cite these entries (via lookup_nu_policy) instead of answering
 * from memory. Update this file when the catalog changes.
 */
import type { ClassStanding, NUpathCode, RequirementStatus } from '@/shared/types/audit';
import type { EscalationId } from '@/shared/types/chat';

export const CATALOG_LAST_REVIEWED = '2026-12-01';

export const CATALOG_URLS = {
  home: 'https://catalog.northeastern.edu/undergraduate/',
  universityRequirements: 'https://catalog.northeastern.edu/undergraduate/university-academics/university-wide-requirements/',
  nupath: 'https://catalog.northeastern.edu/undergraduate/university-academics/nupath/requirements/',
  progression: 'https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/progression-standards',
  registration: 'https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/registration-taking-courses',
  degreesMajorsMinors: 'https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/degrees-majors-minors/',
  policiesIndex: 'https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/',
  darsLegend: 'https://prod-web.neu.edu/darshtml/help/audit_info.html',
  globalServices: 'https://international.northeastern.edu/ogs/',
  bsba: 'https://catalog.northeastern.edu/undergraduate/business/business-administration-bsba/',
  transferDatabase: 'https://ugadmissions.northeastern.edu/transfercredit/TransferCreditEvaluatedStudent2.asp',
  transferPolicies: 'https://admissions.northeastern.edu/wp-content/uploads/2026/07/Northeastern-Transfer-Credit-Policies.pdf',
} as const;

/** Numeric rules used by the deterministic tools. */
export const CREDIT_RULES = {
  standardCourseSh: 4,
  minimumDegreeSh: 128,
  minimumNortheasternSh: 64,
  minimumCumulativeGpa: 2.0,
  firstYearGoodStandingGpa: 1.8,
  fullTimeMinimumSh: 12,
  standardLoadSh: 16,
  /**
   * The catalog defines an overload relative to a program's prescribed curriculum rather than a
   * fixed number. Per the project brief, the app routes any term above this load to an advisor.
   */
  overloadReviewThresholdSh: 18,
  /** More than this many SH while on full-time co-op requires a petition before the term. */
  coopCourseLimitSh: 4,
  minimumTransferGrade: 'C',
} as const;

export const CLASS_STANDING_THRESHOLDS: ReadonlyArray<{ standing: ClassStanding; minimumSh: number }> = [
  { standing: 'SENIOR', minimumSh: 96 },
  { standing: 'JUNIOR', minimumSh: 64 },
  { standing: 'SOPHOMORE', minimumSh: 32 },
  { standing: 'FRESHMAN', minimumSh: 0 },
];

/** Class standing from earned SH (Undergraduate Catalog, Academic Progression Standards). */
export function standingForEarnedSh(earnedSh: number): ClassStanding {
  for (const tier of CLASS_STANDING_THRESHOLDS) {
    if (earnedSh >= tier.minimumSh) return tier.standing;
  }
  return 'FRESHMAN';
}

export interface NUpathAttribute {
  code: NUpathCode;
  name: string;
  shortName: string;
  /** NUpath requirement number (1–11). Writing (9) has three audit codes. */
  requirement: number;
  /** Counts toward the "at most two of requirements 1–8 per course" cap. */
  capped: boolean;
  /** Can be met with transfer or placement-test credit. */
  transferEligible: boolean;
  description: string;
}

export const NUPATH_ATTRIBUTES: Record<NUpathCode, NUpathAttribute> = {
  ND: { code: 'ND', name: 'Engaging with the Natural and Designed World', shortName: 'Natural and Designed World', requirement: 1, capped: true, transferEligible: true, description: 'Scientific investigation and/or engineering design to understand the natural world and change it to meet human needs.' },
  EI: { code: 'EI', name: 'Exploring Creative Expression and Innovation', shortName: 'Creative Expression/Innovation', requirement: 2, capped: true, transferEligible: true, description: 'Studying traditions of creative expression and innovation and developing your own creative process and products.' },
  IC: { code: 'IC', name: 'Interpreting Culture', shortName: 'Interpreting Culture', requirement: 3, capped: true, transferEligible: true, description: 'Analyzing cultural practices, artifacts, and texts through critical reading, observation, and interpretation.' },
  FQ: { code: 'FQ', name: 'Conducting Formal and Quantitative Reasoning', shortName: 'Formal/Quantitative Reasoning', requirement: 4, capped: true, transferEligible: true, description: 'Systematic formal reasoning using mathematics, logic, or software.' },
  SI: { code: 'SI', name: 'Understanding Societies and Institutions', shortName: 'Societies and Institutions', requirement: 5, capped: true, transferEligible: true, description: 'Social-science, historical, or literary methods for understanding human behavior and institutions.' },
  AD: { code: 'AD', name: 'Analyzing and Using Data', shortName: 'Analyzing and Using Data', requirement: 6, capped: true, transferEligible: true, description: 'Methods and tools of data analysis, including ethical concerns such as privacy and fairness.' },
  DD: { code: 'DD', name: 'Engaging Differences and Diversity', shortName: 'Differences and Diversity', requirement: 7, capped: true, transferEligible: true, description: 'Recognizing and understanding human diversity in global, local, and organizational contexts.' },
  ER: { code: 'ER', name: 'Employing Ethical Reasoning', shortName: 'Ethical Reasoning', requirement: 8, capped: true, transferEligible: true, description: 'Analyzing the moral dimensions of situations and conduct using ethical theories and frameworks.' },
  WF: { code: 'WF', name: 'First-Year Writing', shortName: 'First-Year Writing', requirement: 9, capped: false, transferEligible: true, description: 'The first-year writing course (C or better), or qualifying AP/IB/transfer credit.' },
  WD: { code: 'WD', name: 'Advanced Writing in the Disciplines', shortName: 'Advanced Writing', requirement: 9, capped: false, transferEligible: false, description: 'The advanced writing course (C or better); cannot be met with transfer credit.' },
  WI: { code: 'WI', name: 'Writing-Intensive in the Major', shortName: 'Writing-Intensive', requirement: 9, capped: false, transferEligible: false, description: 'At least two writing-intensive courses embedded in your major.' },
  EX: { code: 'EX', name: 'Integrating Knowledge and Skills Through Experience', shortName: 'Integration of Experience', requirement: 10, capped: false, transferEligible: false, description: 'Learning through direct experience and reflection, most commonly co-op.' },
  CE: { code: 'CE', name: 'Demonstrating Thought and Action in a Capstone', shortName: 'Capstone Experience', requirement: 11, capped: false, transferEligible: false, description: 'A capstone course in your major.' },
};

export const NUPATH_ORDER: readonly NUpathCode[] = ['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE'];

/** Requirement-level codes (myPAWS legend; OPT from the project brief). */
export const DARS_REQUIREMENT_STATUS: Record<RequirementStatus, { label: string; meaning: string }> = {
  OK: { label: 'Complete', meaning: 'The whole requirement, including every sub-section, is satisfied.' },
  IP: { label: 'In progress', meaning: 'Will be satisfied once in-progress or registered courses are completed successfully.' },
  NO: { label: 'Not complete', meaning: 'At least one sub-section is not complete; look for "-" markers inside the requirement.' },
  NA: { label: 'No longer applicable', meaning: 'An alternative ("OR") group was already satisfied, so this one is no longer needed.' },
  OPT: { label: 'Optional', meaning: 'Optional or informational section; it does not block graduation.' },
};

export const DARS_SUBREQUIREMENT_MARKERS: ReadonlyArray<{ marker: string; meaning: string }> = [
  { marker: '+', meaning: 'Sub-section complete. Every sub-section needs a "+" for the requirement to be OK.' },
  { marker: '-', meaning: 'Sub-section not complete; this is what keeps the requirement from being OK.' },
  { marker: 'IP', meaning: 'Sub-section will be complete once in-progress work finishes.' },
  { marker: 'OR', meaning: 'Choose the previous sub-section OR this one.' },
  { marker: 'NA', meaning: 'No longer needed because an OR alternative was satisfied.' },
];

export const DARS_GRADE_CODES: ReadonlyArray<{ code: string; label: string; meaning: string }> = [
  { code: 'RG', label: 'Registered', meaning: 'In progress, or registered for a future term.' },
  { code: 'T', label: 'Transfer', meaning: 'Transfer credit. Northeastern does not transfer grades or GPA, so it counts toward hours and requirements but not your NU GPA.' },
  { code: 'W', label: 'Withdrawn', meaning: 'Withdrew from the course; no credit earned.' },
  { code: 'I', label: 'Incomplete', meaning: 'Incomplete; no credit until the grade is resolved.' },
  { code: 'NE', label: 'Not enrolled', meaning: 'Registered but never attended; not calculated in GPA.' },
  { code: 'NR', label: 'Not recorded', meaning: 'A grade sheet was run but no grade has been received.' },
  { code: 'Z', label: 'Pending grade', meaning: 'Placeholder until the grade is processed; check with the Registrar or your professor if it lingers.' },
  { code: 'WA', label: 'Weighted average', meaning: 'Several legacy quarter courses combined into one semester course.' },
];

export const DARS_COURSE_SYMBOLS: ReadonlyArray<{ code: string; label: string; meaning: string }> = [
  { code: 'RP', label: 'Repeated', meaning: 'A repeat that replaces the credit and GPA of the first attempt.' },
  { code: '>X', label: 'Duplicate', meaning: 'The earlier attempt of a repeated course; it lost its credit and GPA weight in favor of the repeat.' },
  { code: 'R', label: 'Repeatable', meaning: 'A repeatable course (for example an ensemble or topics course) taken more than once.' },
  { code: '(R)', label: 'Required', meaning: 'A specific course that is required within a list of choices.' },
  { code: 'IP', label: 'In progress', meaning: 'A course you are currently enrolled in.' },
  { code: '+ / ++', label: 'More info', meaning: '"+" left of a course: combined with another (quarter) course; "++" after a title: more titles than fit.' },
];

export interface PolicyCitation {
  source: string;
  section: string;
  url: string;
}

export type PolicyBasis = 'CATALOG' | 'DARS_LEGEND' | 'PROJECT_BRIEF';

export interface PolicyEntry {
  id: string;
  title: string;
  keywords: string[];
  summary: string;
  rules: string[];
  citation: PolicyCitation;
  basis: PolicyBasis;
  escalations?: EscalationId[];
  caveat?: string;
}

const UG_CATALOG = 'Northeastern University Undergraduate Catalog';
const DARS_HELP = 'Northeastern myPAWS Degree Audit legend';

const BASE_POLICIES: PolicyEntry[] = [
  {
    id: 'credit-hours',
    title: 'Semester hours (SH) and course credit',
    keywords: ['semester hours', 'sh', 'credit hours', 'credits', 'how many credits', 'lab', 'recitation', '4 credit', 'four credit'],
    summary: 'Northeastern measures credit in semester hours (SH). Most courses carry 4 SH; labs and recitations attached to a course commonly carry 1 SH.',
    rules: [
      'Most undergraduate courses are 4 SH; four of them make up the standard 16 SH semester.',
      'Labs and recitations attached to a course commonly carry 1 SH. The course catalog entry lists each course\'s exact hours.',
      'Your degree audit shows the exact SH applied for every course on its course lines.',
    ],
    citation: { source: UG_CATALOG, section: 'Course Descriptions and Plans of Study', url: CATALOG_URLS.home },
    basis: 'CATALOG',
  },
  {
    id: 'degree-minimums',
    title: 'Universitywide degree minimums',
    keywords: ['graduate', 'graduation requirements', '128', 'minimum credits', 'total hours', 'residency', '64', 'how many credits to graduate', 'degree requirements', 'gpa to graduate'],
    summary: 'Every bachelor\'s degree requires at least 128 SH, a 2.000 cumulative GPA, and at least 64 SH earned at Northeastern; individual programs can require more.',
    rules: [
      'Minimum 128 total semester hours.',
      'Minimum 2.000 cumulative GPA.',
      'At least 64 semester hours must be earned at Northeastern to receive a bachelor\'s degree.',
      'Individual programs may exceed these minimums (some programs, commonly in engineering and pharmacy, require more than 128 SH). The total-hours requirement printed on your own audit is the one that applies to you.',
      'Some colleges add a minimum GPA in major coursework; check your college\'s section of the catalog.',
    ],
    citation: { source: UG_CATALOG, section: 'Universitywide Requirements', url: CATALOG_URLS.universityRequirements },
    basis: 'CATALOG',
  },
  {
    id: 'full-time-status',
    title: 'Full-time status and the standard load',
    keywords: ['full time', 'full-time', 'part time', '12 credits', '12 sh', '16 credits', 'standard load', 'course load', 'how many classes'],
    summary: 'Undergraduates are full-time with at least 12 SH in a semester; the standard workload expectation is 16 SH.',
    rules: [
      'An undergraduate enrolled in 12 or more semester hours in a semester is full-time.',
      'The standard workload expectation is 16 SH per semester (typically four 4-SH courses).',
      'Full-time status can be defined differently for federal financial aid, scholarships, housing, health insurance, or visa purposes; confirm with the office involved before planning a lighter load.',
    ],
    citation: { source: UG_CATALOG, section: 'Academic Progression Standards; Student Time Status', url: CATALOG_URLS.progression },
    basis: 'CATALOG',
  },
  {
    id: 'reduced-load',
    title: 'Reduced course load (below 12 SH)',
    keywords: ['reduced load', 'drop below', 'part-time', 'less than 12', 'under 12', 'fewer classes', 'drop a class', 'petition to reduce load'],
    summary: 'Dropping below 12 SH needs an approved Undergraduate Petition to Reduce Load and can affect housing, financial aid, visa status, and health insurance.',
    rules: [
      'Full-time undergraduates are generally expected to carry a full-time load toward their degree.',
      'Tuition adjustments for a reduced load are made only when the Undergraduate Petition to Reduce Load is approved by your academic advisor, and the petition must be submitted before the term starts.',
      'A reduced load is billed per credit hour (1/16 of full-semester tuition per SH). No rebate is given when you voluntarily drop a course.',
      'A reduced load may affect housing, degree progress, financial aid, visa status, and health insurance; check with those offices first.',
      'International students must speak with an Office of Global Services advisor before dropping a course; dropping below full-time is restricted by federal regulations.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Reduced Load Policies', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
    escalations: ['REDUCED_LOAD'],
  },
  {
    id: 'course-overload',
    title: 'Course overloads',
    keywords: ['overload', '18 credits', '19 credits', '20 credits', 'five classes', '5 classes', 'extra class', 'more than 16', 'max credits', 'maximum credits'],
    summary: 'An overload means enrolling in more courses than your program\'s curriculum prescribes; register for one only after consulting your academic advisor.',
    rules: [
      'Northeastern defines an overload as being enrolled in more courses than your program\'s curriculum prescribes.',
      'To register for an overload, consult your academic advisor. Student Financial Services sets any overload tuition.',
      'Full-time students may audit one class per term as an overload above 16 SH at no extra charge (by petition; audits earn no credit and first-year students may not audit).',
      'This app flags any planned term above 18 SH for advisor sign-off and notes loads above the 16 SH standard.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Overload Policy; Audit Policy', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
    escalations: ['OVERLOAD'],
    caveat: 'The 18 SH review threshold is this app\'s configuration from the project brief, not a catalog figure.',
  },
  {
    id: 'academic-standing',
    title: 'Good standing, academic probation, and dismissal',
    keywords: ['probation', 'academic standing', 'good standing', 'dismissal', 'dismissed', 'appeal', 'low gpa', 'gpa below 2', 'academic warning', 'failing'],
    summary: 'Good standing requires a 1.800 GPA during freshman year, a 2.000 cumulative GPA afterward, and at least 12 SH earned in the semester just completed.',
    rules: [
      'Good standing: an overall GPA of at least 1.800 at the end of each semester of freshman year, and a cumulative GPA of at least 2.000 at the end of each semester after that.',
      'Good standing also requires earning at least 12 semester hours in the semester just completed.',
      'Full-time students who miss these criteria are placed on academic probation for the following semester. Probation appears on the internal record, not the transcript.',
      'If a pending incomplete leaves you below full-time at review, the probation determination is temporary until the incomplete is resolved.',
      'Students who remain on probation after two full-term semesters may be dismissed. A GPA below 1.000, or fewer than 4 earned SH in a semester or cumulatively, may also lead to dismissal at the college\'s discretion.',
      'Appeals go to your college\'s Academic Standing Committee; generally no more than one additional full-term semester is granted to regain good standing.',
      'Colleges can add their own progression standards, and international students should consult the Office of Global Services about how a dismissal affects visa status.',
    ],
    citation: { source: UG_CATALOG, section: 'Academic Progression Standards', url: CATALOG_URLS.progression },
    basis: 'CATALOG',
    escalations: ['ACADEMIC_STANDING'],
  },
  {
    id: 'class-standing',
    title: 'Class standing (freshman through senior)',
    keywords: ['class standing', 'junior standing', 'senior standing', 'sophomore', 'freshman', 'what year am i', 'year standing'],
    summary: 'Class standing is set by earned semester hours: freshman under 32, sophomore 32+, junior 64+, senior 96+.',
    rules: [
      'Freshman: fewer than 32 earned SH.',
      'Sophomore: at least 32 but fewer than 64 earned SH.',
      'Junior: at least 64 but fewer than 96 earned SH.',
      'Senior: at least 96 earned SH.',
      'In-progress courses don\'t count until grades post.',
    ],
    citation: { source: UG_CATALOG, section: 'Academic Progression Standards — Definition of Freshman, Sophomore, Junior, and Senior', url: CATALOG_URLS.progression },
    basis: 'CATALOG',
  },
  {
    id: 'catalog-year',
    title: 'Catalog year',
    keywords: ['catalog year', 'which catalog', 'requirements changed', 'new requirements', 'switch catalog', 'old requirements'],
    summary: 'Your catalog year is the year you entered your program, and it binds you to that year\'s requirements.',
    rules: [
      'The catalog year on your audit header is the official year you entered the program; it binds you to the requirements published for that year.',
      'Concentration requirements follow the same catalog year as your major. Requirements from a major in one catalog year can\'t be combined with concentration requirements from another.',
      'To pursue a concentration introduced in a later catalog year, you must move fully to that catalog year, adopting both its major and concentration requirements.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Catalog-Year Policy; myPAWS legend', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
  },
  {
    id: 'bs-vs-ba',
    title: 'B.S. vs. B.A. degrees',
    keywords: ['bs vs ba', 'b.s.', 'b.a.', 'bachelor of arts', 'bachelor of science', 'language requirement', 'foreign language', 'ba core'],
    summary: 'B.S. and B.A. programs differ in major depth and elective flexibility, and B.A. candidates must also complete the BA core, including language proficiency.',
    rules: [
      'B.S. and B.A. programs differ in major depth and elective flexibility; compare the specific program pages in the catalog.',
      'B.A. candidates complete the BA core in addition to NUpath, which includes language proficiency.',
      'Elementary-level proficiency: for example, elementary courses numbered 1101 and 1102 with C– or better, qualifying AP or IB results, transfer credit for 1102, or a placement assessment. Satisfactory/unsatisfactory grades can\'t be used.',
      'Intermediate level: a course at the 2101 level in the same language, an approved culture/history/society course, or a proficiency interview, as the catalog specifies.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements — BA Core Requirements', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'combined-majors',
    title: 'Combined majors',
    keywords: ['combined major', 'combined majors', 'interdisciplinary major', 'two disciplines', 'combined vs double', 'combined or double'],
    summary: 'A combined major is one major spanning two disciplines, with at least nine courses from each and no more than two courses counting for both.',
    rules: [
      'A combined major includes at least nine courses from each of the two participating disciplines.',
      'No more than two courses may count for both disciplines, so the combined major has at least 16 courses.',
      'It builds in several points of integration, such as bridge courses, experiential learning, and research or creative work.',
      'A home college is designated (most combined majors let you choose). You graduate with one major, one degree, and one diploma; the combined major and home college appear on the transcript and diploma.',
      'You request a combined major through the standard change-of-major process; declaring early helps when the disciplines are highly structured.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Combined Majors', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
  },
  {
    id: 'double-majors',
    title: 'Double majors',
    keywords: ['double major', 'second major', 'two majors', 'double majoring'],
    summary: 'A double major means gaining admission to a second major and completing all requirements of both.',
    rules: [
      'You earn a double major by gaining admission to the second major and completing all requirements for both majors.',
      'Because some pairs overlap significantly, every double-major proposal must be approved by the home college of each major.',
      'You receive one degree and one diploma; both majors appear on the transcript.',
      'If the majors are in different colleges, the degree is associated with the major in your home college.',
      'In older myPAWS audits, a second major may need to be run as a separate audit to check progress.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Double Major', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
  },
  {
    id: 'concentrations',
    title: 'Concentrations',
    keywords: ['concentration', 'concentrations', 'specialization', 'second concentration', 'dual concentration'],
    summary: 'A concentration is a focus area of at least three courses (12 SH) within a degree program.',
    rules: [
      'A concentration consists of at least three courses (12 SH) within a program.',
      'Concentrations are open to students pursuing the aligned degree program, and completing one may be a graduation requirement for that degree.',
      'Concentration requirements follow your major\'s catalog year.',
      'Whether a course can count toward two concentrations is set by each program; your audit shows how DARS applied it, and your advisor can confirm.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Concentrations', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
  },
  {
    id: 'minors',
    title: 'Minors',
    keywords: ['minor', 'minors', 'add a minor', 'finish my minor', 'double count minor', 'minor overlap', 'declare a minor'],
    summary: 'A minor is at least four courses (16 SH); up to 50% of a minor\'s required credits can double-count from your major, transfer credit, or advanced standing credit.',
    rules: [
      'A minor consists of at least four courses (16 SH) defined by a department or interdisciplinary program; some also require background courses.',
      'You may double-count at most 50% of the credits required for a minor from your major, transfer credit, or advanced-standing credit. Individual programs may be stricter.',
      'Your major and minor can\'t be the same program when the minor\'s courses are a subset of your major\'s required courses.',
      'Declare a minor as early as possible and no later than the end of your junior year.',
      'Minor and major requirements must be completed concurrently; you may not extend your program of study to finish a minor.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Minors', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
  },
  {
    id: 'declaring-changing-majors',
    title: 'Declaring and changing majors',
    keywords: ['declare major', 'change major', 'change of major', 'switch major', 'changing majors', 'undeclared', 'transition term', 'what-if audit'],
    summary: 'Declare a major by the end of sophomore year; changing majors requires meeting the receiving major\'s entry or transition criteria.',
    rules: [
      'Students must declare a major no later than the end of the sophomore year.',
      'To change majors you must meet the receiving major\'s criteria for immediate entry, or have a cumulative GPA of at least 2.000 and complete its transition criteria. Below 2.000, the change is at the receiving major\'s discretion.',
      'Discuss a change in person with an advisor in the receiving major; some majors require an audition or portfolio, and some colleges have application deadlines.',
      'International students must inform the Office of Global Services of any change of major.',
    ],
    citation: { source: UG_CATALOG, section: 'Degrees, Majors, and Minors — Declaring and Changing Majors', url: CATALOG_URLS.degreesMajorsMinors },
    basis: 'CATALOG',
    escalations: ['CHANGE_OF_MAJOR'],
  },
  {
    id: 'nupath-overview',
    title: 'NUpath overview',
    keywords: ['nupath', 'core', 'gen ed', 'general education', 'core curriculum', 'nupath requirements', 'attributes'],
    summary: 'NUpath is Northeastern\'s set of 11 competency-based general education requirements that every undergraduate completes.',
    rules: [
      'NUpath has 11 requirements: Natural and Designed World (ND), Creative Expression/Innovation (EI), Interpreting Culture (IC), Formal/Quantitative Reasoning (FQ), Societies and Institutions (SI), Analyzing and Using Data (AD), Differences and Diversity (DD), Ethical Reasoning (ER), Writing Across Audiences and Genres (WF, WD, WI), Integration of Experience (EX), and Capstone Experience (CE).',
      'NUpath applies to students who entered as freshmen in fall 2016 or later.',
      'Courses that meet major, minor, or concentration requirements can also meet NUpath; there are no course-level or semester-hour restrictions.',
      'Use the Self-Service Banner "Browse Classes" tool to find sections that carry a NUpath attribute.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'nupath-double-counting',
    title: 'NUpath double-counting (the two-attribute cap)',
    keywords: ['double count', 'double-count', 'two attributes', 'two nupath', 'cap', 'one course two requirements', 'multiple attributes', 'count for both'],
    summary: 'One course can count toward at most two of NUpath requirements 1–8; writing-intensive (WI), capstone (CE), and experiential (EX) are not limited by that cap.',
    rules: [
      'A single course can count for up to two of requirements 1–8: ND, EI, IC, FQ, SI, AD, DD, and ER.',
      'Writing-intensive in the major (WI), capstone (CE), and experiential (EX) are not limited by that cap. For example, one course could carry DD and SI and also fulfill WI and CE.',
      'Courses used for a major, minor, or concentration fulfill any NUpath attributes they carry at the same time.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'nupath-pass-fail',
    title: 'NUpath and satisfactory/unsatisfactory grading',
    keywords: ['pass fail nupath', 's/u nupath', 'satisfactory nupath', 'pass/fail'],
    summary: 'No course completed on a satisfactory/unsatisfactory (pass/fail) basis can satisfy a NUpath requirement.',
    rules: ['No course completed on a satisfactory/unsatisfactory grading basis can be used to satisfy a NUpath requirement.'],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'nupath-transfer',
    title: 'NUpath with transfer, AP, IB, and placement credit',
    keywords: ['ap credit nupath', 'transfer nupath', 'ib nupath', 'placement test', 'ap credit', 'ap scores'],
    summary: 'Transfer and placement-test credit carries the NUpath attributes of its Northeastern equivalent, for up to five of requirements 1–8.',
    rules: [
      'Transfer credit and placement tests can meet the NUpath attributes of their Northeastern course equivalents.',
      'Up to five of requirements 1–8 (ND, EI, IC, FQ, SI, AD, DD, ER) can be met with transferred or placement-test credit.',
      'Transfer credit can\'t fulfill the capstone (CE) or experiential (EX) requirements.',
      'Of the writing requirements, only first-year writing (WF) can be met with transfer or placement-test credit.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'writing-requirements',
    title: 'Writing requirements (WF, WD, WI)',
    keywords: ['writing requirement', 'first-year writing', 'advanced writing', 'awd', 'writing intensive', 'wf', 'wd', 'wi', 'engw'],
    summary: 'Writing Across Audiences and Genres is met by four courses: first-year writing, advanced writing in the disciplines, and at least two writing-intensive courses in the major.',
    rules: [
      'First-year writing (WF): earn a C or better in an approved first-year writing course, or qualifying AP/IB scores or transfer credit.',
      'Advanced Writing in the Disciplines (WD): you\'re eligible once you\'ve satisfied first-year writing, have at least 64 SH (counting the semester you enroll in the course), and have junior or senior standing. Take it before 96 SH if you can. Transfer credit can\'t satisfy it, and you need a C or better.',
      'Writing-intensive in the major (WI): each major includes at least two writing-intensive courses.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements — Writing-Intensive Courses', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'capstone-requirement',
    title: 'Capstone requirement (CE)',
    keywords: ['capstone', 'ce', 'senior capstone'],
    summary: 'Every student takes at least one capstone course, completed within the major.',
    rules: [
      'Each student must take at least one course designated as a capstone experience, and must complete a capstone in their major.',
      'With multiple majors (combined or double), the units may specify which major\'s capstone to take or leave the choice to you.',
      'Transfer credit can\'t fulfill the capstone requirement.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements — Capstone Experience', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
  },
  {
    id: 'experiential-requirement',
    title: 'Experiential requirement (EX)',
    keywords: ['experiential', 'ex requirement', 'integration of experience', 'co-op nupath', 'dialogue of civilizations'],
    summary: 'EX is met through direct experience plus reflection, most commonly co-op; transfer credit can\'t satisfy it.',
    rules: [
      'EX asks students to apply knowledge in authentic contexts and reflect on what they learned.',
      'Co-op is the most common route; the NUpath framework also lists experiences such as service-learning courses, research-intensive courses, and Dialogue of Civilizations programs.',
      'Transfer credit can\'t fulfill EX, and EX isn\'t limited by the two-attribute cap.',
    ],
    citation: { source: UG_CATALOG, section: 'NUpath Requirements — Integration of Experience', url: CATALOG_URLS.nupath },
    basis: 'CATALOG',
    caveat: 'Confirm that a specific experience carries EX on your audit before counting on it.',
  },
  {
    id: 'coop-and-courses',
    title: 'Co-op: calendar and taking courses while on co-op',
    keywords: ['co-op', 'coop', 'co op', 'on co-op', 'during co-op', 'class during co-op', 'co-op cycle', 'spring co-op', 'fall co-op', 'co-op hold', 'co-op eligibility'],
    summary: 'Co-ops alternate with academic semesters; taking more than 4 SH while on full-time co-op requires a petition approved before the term starts.',
    rules: [
      'Co-op alternates with academic semesters. Each program\'s catalog page shows sample plans of study, for example co-ops aligned with spring + summer 1 or with summer 2 + fall.',
      'To take more than 4 SH while on full-time co-op, file the petition registration form with your college academic advising office before the term begins. Without approval from your academic advisor and co-op coordinator, you\'ll be dropped from preregistered courses.',
      'Courses taken while on co-op are billed at the per-credit-hour tuition rate.',
      'Co-op eligibility, holds, and search requirements are handled by your co-op coordinator.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Taking Courses While on Co-op', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
    escalations: ['COOP'],
  },
  {
    id: 'transfer-credit',
    title: 'Transfer credit',
    keywords: ['transfer credit', 'transfer', 'community college', 'summer class elsewhere', 'another school', 'equivalency', 'equivalent', 'take a class at another'],
    summary: 'Transfer credit shows as "T": it counts toward hours and requirements but carries no grade or NU GPA, and courses taken elsewhere after you matriculate need prior approval.',
    rules: [
      'Northeastern doesn\'t transfer grades or GPA from other institutions; transfer courses appear on your audit with a "T".',
      'After you matriculate, you\'re expected to complete coursework at Northeastern, a formal partner, or an approved study-abroad program. To take a course elsewhere, petition your college and get prior approval from your college academic advisor.',
      'You must earn a C (2.000) or better for a course to be considered for transfer. The Office of the University Registrar validates the institution\'s accreditation.',
      'NUpath limits for transfer and placement credit also apply (see NUpath with transfer credit).',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Transfer Credits for Current Students', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
    escalations: ['TRANSFER_CREDIT'],
  },
  {
    id: 'transfer-equivalency-database',
    title: 'The Transfer Equivalency Database',
    keywords: ['equivalency database', 'transfer database', 'will my class transfer', 'does it transfer', 'course equivalency', 'transfer equivalency', 'not in the database', 'syllabus', 'summer class elsewhere'],
    summary: 'Northeastern publishes how courses at other schools, AP/IB exams and study-abroad courses have transferred before; a course that isn\'t listed hasn\'t been reviewed yet.',
    rules: [
      'The Transfer Equivalency Database lists courses at other institutions (and AP, IB and other exams) that Northeastern faculty have evaluated, with the Northeastern equivalent, effective dates and NUpath attributes.',
      'Evaluations in the database are a guide and are subject to change; the Registrar makes the final decision.',
      'A course that is not in the database has not been reviewed by a faculty member. New evaluations are done only for admitted students and need a full syllabus.',
      'Continuing students who want to take a course elsewhere must get prior, documented approval from their college academic advisor.',
      'Ask an Advisor\'s check_transfer_credit tool reads this database and applies the rules below.',
    ],
    citation: { source: 'Northeastern Transfer Equivalency Database', section: 'Transfer Credit Policies', url: CATALOG_URLS.transferDatabase },
    basis: 'CATALOG',
    escalations: ['TRANSFER_CREDIT'],
  },
  {
    id: 'transfer-credit-limits',
    title: 'Transfer credit limits and eligibility',
    keywords: ['transfer limit', 'how many transfer credits', '60 credits', '80 credits', 'maximum transfer', 'c or higher', 'pass fail transfer', 'old course', 'years ago', 'remedial', 'quarter hours', 'repeated course transfer'],
    summary: 'Only courses with a C or higher transfer, at most 60 SH from two-year schools and 80 SH in total, and old math/science (5+ years) or liberal arts (10+ years) courses aren\'t considered.',
    rules: [
      'Credit must be submitted on an official transcript from the other institution.',
      'At most 60 semester hours from two-year and 80 from four-year accredited institutions, or 80 from a combination of the two, can count toward a Northeastern degree.',
      'Only academic credit courses with a grade of C or higher can be accepted; pass/fail grades do not transfer.',
      'Remedial, developmental, ESL, physical education and military courses are not transferable.',
      'When a course was repeated, only the most recent attempt is eligible.',
      'Credit is granted in semester hours according to AACRAO translation standards (quarter hours convert at two-thirds).',
      'Liberal arts courses taken more than 10 years ago, and math and science courses taken more than 5 years ago, are not considered.',
      'Students have up to one semester after matriculation to reconcile transfer credit.',
      'Transfer credit does not reduce the 64 SH that must be earned at Northeastern.',
    ],
    citation: { source: 'Northeastern Transfer Equivalency Database', section: 'Transfer Credit Policies', url: CATALOG_URLS.transferDatabase },
    basis: 'CATALOG',
    escalations: ['TRANSFER_CREDIT'],
  },
  {
    id: 'exam-credit',
    title: 'AP, IB and other exam credit',
    keywords: ['ap credit', 'ap score', 'ap exam', 'ib credit', 'ib score', 'higher level', 'standard level', 'a-level', 'exam credit', 'advanced credit', 'score of 4', 'score of 5'],
    summary: 'AP exams earn credit with a 4 or 5 and IB Higher Level exams with a 5 or higher (Standard Level earns none), up to 32 SH of advanced credit.',
    rules: [
      'Advanced Placement: scores of 4 or 5.',
      'International Baccalaureate: Higher Level scores of 5 or higher; Standard Level exams earn no credit.',
      'Advanced exams (AP, IB and some international matriculation exams) can earn up to 32 semester hours of advanced credit.',
      'Official results must be sent to Northeastern directly by the examining body (AP scores to CEEB code 3667).',
      'The Northeastern equivalent for each exam is listed in the Transfer Equivalency Database; exam credit carries that course\'s NUpath attributes within the NUpath transfer limits.',
    ],
    citation: { source: 'Northeastern Undergraduate Admissions', section: 'Transfer Credit Policies 2026–2027 (Test Credit)', url: CATALOG_URLS.transferPolicies },
    basis: 'CATALOG',
    escalations: ['TRANSFER_CREDIT'],
    caveat: 'Admissions publishes these charts each year; the year you were admitted governs.',
  },
  {
    id: 'repeated-courses',
    title: 'Repeated courses on the audit (RP and >X)',
    keywords: ['repeat', 'retake', 'repeated', 'rp', '>x', 'duplicate', 'retaking a class', 'grade replacement'],
    summary: 'On the audit, "RP" marks a repeat that replaces the first attempt\'s credit and GPA, and ">X" marks the earlier attempt that lost its credit.',
    rules: [
      'RP: a course that has been repeated; it replaces the credit and GPA of the first occurrence.',
      '>X: the first occurrence of a repeated course; it lost its credit and GPA weight in favor of the repeat, so it adds no credit.',
      'R: a repeatable course (for example an ensemble or topics course) taken more than once, where each attempt can count.',
      'For limits on retakes and how grades show on the transcript, see the catalog\'s Retaking Courses policy and talk with your advisor.',
    ],
    citation: { source: DARS_HELP, section: 'Symbols Next to Courses/Titles', url: CATALOG_URLS.darsLegend },
    basis: 'DARS_LEGEND',
  },
  {
    id: 'course-prerequisites',
    title: 'Course prerequisites',
    keywords: ['prerequisite', 'prereq', 'prereqs', 'eligible to take', 'can i take', 'corequisite'],
    summary: 'You\'re expected to meet the prerequisites listed in each course description; grades of F, U, I, X, or W in a prerequisite don\'t normally count.',
    rules: [
      'Students are expected to meet prerequisites as listed in each course\'s description.',
      'Grades of F, U, I, X, or W in prerequisite courses do not normally fulfill requirements.',
      'Exceptions must be authorized by the instructor teaching the course.',
      'Prerequisites are listed in each course\'s catalog description and in Banner course details.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Course Prerequisites', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
  },
  {
    id: 'pass-fail-su',
    title: 'Satisfactory/unsatisfactory (pass/fail) grading',
    keywords: ['pass fail', 'pass/fail', 's/u', 'satisfactory unsatisfactory', 'take a class pass fail'],
    summary: 'Students not on probation may take one S/U course per semester with college permission, normally only for open electives; S/U grades don\'t count in GPA.',
    rules: [
      'If you\'re not on academic probation, you may register for one satisfactory/unsatisfactory course per semester when your college permits it and the course is offered that way.',
      'S/U courses are normally limited to electives outside your major, minor, and NUpath requirements; in general they can satisfy only open electives. Meet with your advisor before electing S/U.',
      'S/U grades don\'t figure in your GPA; they appear as S or U on your record.',
      'Declare S/U by the end of the second week of the semester (an instructor may extend this) using the Petition to Elect Satisfactory/Unsatisfactory Grade.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses — Satisfactory/Unsatisfactory System', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
  },
  {
    id: 'registration-basics',
    title: 'Registration basics and live course data',
    keywords: ['register', 'registration', 'crn', 'seats', 'open seats', 'waitlist', 'section', 'meeting time', 'banner', 'student hub', 'when is it offered', 'schedule'],
    summary: 'Register through Student Hub; seat counts, sections, meeting times, and CRNs live in Banner, which this app can\'t see.',
    rules: [
      'Most registration after the first year happens through Student Hub, and you must complete "I Am Here" registration just before classes start to remain enrolled.',
      'Class adds must be registered by the end of the 14th class day.',
      'Open seats, sections, meeting times, CRNs, waitlists, instructors, and term offerings are live Banner data. Use Banner "Browse Classes" through Student Hub, which can also filter by NUpath attribute.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
  },
  {
    id: 'international-students',
    title: 'International students (F-1 / J-1) and enrollment',
    keywords: ['international', 'f-1', 'f1', 'j-1', 'j1', 'visa', 'ogs', 'office of global services', 'i-20', 'sevis', 'full time visa'],
    summary: 'F-1 and J-1 students must talk with the Office of Global Services before dropping a course; dropping below full-time is restricted by federal regulations.',
    rules: [
      'International students must speak with an advisor at the Office of Global Services (OGS) before dropping a course. Permission to drop below full-time status is restricted by federal regulations.',
      'International students must inform OGS of any change of major.',
      'International students should consult OGS about how an academic dismissal affects nonimmigrant status.',
    ],
    citation: { source: UG_CATALOG, section: 'Registration and Taking Courses; Degrees, Majors, and Minors; Academic Progression Standards', url: CATALOG_URLS.registration },
    basis: 'CATALOG',
    escalations: ['INTERNATIONAL'],
  },
  {
    id: 'petitions-exceptions',
    title: 'Petitions, substitutions, and waivers',
    keywords: ['petition', 'substitution', 'substitute', 'waiver', 'waive', 'exception', 'count this course instead'],
    summary: 'Course substitutions, waivers, and policy exceptions are decided by your college, not by the audit or this app.',
    rules: [
      'Substitutions, waivers, and exceptions to degree requirements go through your college academic advising office.',
      'Your audit changes only after an approved exception is recorded, so re-run it afterward to confirm.',
    ],
    citation: { source: UG_CATALOG, section: 'Academic Policies and Procedures', url: CATALOG_URLS.policiesIndex },
    basis: 'PROJECT_BRIEF',
    escalations: ['PETITION_EXCEPTION'],
    caveat: 'Petition forms and deadlines vary by college; ask your college advising office.',
  },
  {
    id: 'graduation-clearance',
    title: 'Applying for graduation and degree clearance',
    keywords: ['apply for graduation', 'graduation application', 'clear to graduate', 'graduation clearance', 'commencement', 'on track to graduate'],
    summary: 'The degree audit is a planning tool; your college confirms final degree clearance.',
    rules: [
      'In the audit header, an expected graduation date printed as Month-Year (for example MAY-2028) is still a planning date; MM/YYYY (for example 05/2028) means you have applied for graduation.',
      'Final clearance is confirmed by your college and the Office of the University Registrar, so review your plan with your advisor before you apply.',
    ],
    citation: { source: DARS_HELP, section: 'Header Information', url: CATALOG_URLS.darsLegend },
    basis: 'PROJECT_BRIEF',
    escalations: ['GRADUATION_CLEARANCE'],
  },
  {
    id: 'bsba-concentrations',
    title: 'BSBA concentrations and double-counting',
    keywords: ['bsba', 'business concentration', 'third concentration', 'three concentrations', 'second concentration', 'double count concentration', "d'amore-mckim", 'fintech concentration', 'finance concentration', 'marketing concentration', 'business gpa'],
    summary: 'The BSBA requires one concentration and allows an optional second; concentration pages limit how many courses can count in two concentrations.',
    rules: [
      'Business Administration, BSBA (Boston): one concentration is required and a second concentration is optional.',
      'The BSBA requires 128 total semester hours and a minimum 2.000 GPA in business courses.',
      'Finance concentration: students may double count up to one course in another business concentration.',
      'Fintech concentration: only one course may be double counted with another concentration, and only one course outside Finance may be applied to it.',
      'A plan with more than two concentrations, or one that relies on more double-counting than these pages allow, needs your academic advisor to confirm it.',
    ],
    citation: { source: UG_CATALOG, section: 'Business Administration, BSBA (Boston); Concentrations in Finance and Fintech', url: CATALOG_URLS.bsba },
    basis: 'CATALOG',
    escalations: ['PETITION_EXCEPTION'],
    caveat: 'Quoted from the 2026–2027 catalog pages; the catalog year on your audit governs.',
  },
  {
    id: 'dars-requirement-status',
    title: 'Reading your audit: OK, IP, NO, NA, OPT, +, -',
    keywords: ['ok', 'ip', 'no', 'na', 'opt', 'status code', 'what does no mean', 'what does ip mean', 'audit codes', 'read my audit', 'degree audit symbols', 'minus sign', 'plus sign', 'or requirement'],
    summary: 'OK = complete, IP = complete once in-progress courses finish, NO = not complete, NA = no longer needed because an OR alternative was satisfied, OPT = optional.',
    rules: [
      ...Object.entries(DARS_REQUIREMENT_STATUS).map(([code, value]) => `${code}: ${value.label}. ${value.meaning}`),
      ...DARS_SUBREQUIREMENT_MARKERS.map((m) => `${m.marker}: ${m.meaning}`),
    ],
    citation: { source: DARS_HELP, section: 'Requirement Status on the Left Side of Audit', url: CATALOG_URLS.darsLegend },
    basis: 'DARS_LEGEND',
  },
  {
    id: 'dars-course-codes',
    title: 'Reading your audit: grade and course codes (RG, T, RP, >X, W, I, NE, Z)',
    keywords: ['rg', 'registered', 't grade', 'transfer code', 'rp', '>x', 'w', 'withdrawn', 'incomplete', 'ne', 'not enrolled', 'z grade', 'pending grade', 'nr', 'grade codes', 'what does rg mean'],
    summary: 'RG = registered or in progress, T = transfer, RP = repeat that replaces the first attempt, >X = earlier attempt with no credit, plus W, I, NE, NR, and Z for unfinished or non-credit outcomes.',
    rules: [
      ...DARS_GRADE_CODES.map((g) => `${g.code} (${g.label}): ${g.meaning}`),
      ...DARS_COURSE_SYMBOLS.map((s) => `${s.code} (${s.label}): ${s.meaning}`),
    ],
    citation: { source: DARS_HELP, section: 'Unfamiliar Grades; Symbols Next to Courses/Titles', url: CATALOG_URLS.darsLegend },
    basis: 'DARS_LEGEND',
  },
  {
    id: 'dars-header',
    title: 'Reading your audit: header fields',
    keywords: ['program code', 'audit header', 'expected graduation', 'graduation date', 'month-year', 'mm/yyyy'],
    summary: 'The header shows your program code, catalog year, and expected graduation date.',
    rules: [
      'Program Code: the degree code the audit was run under.',
      'Catalog Year: the official year you entered the program, which binds you to that year\'s requirements.',
      'Expected Graduation Date: Month-Year (e.g., MAY-2028) while it\'s a planning date; MM/YYYY (e.g., 05/2028) once you\'ve applied for graduation.',
    ],
    citation: { source: DARS_HELP, section: 'Header Information', url: CATALOG_URLS.darsLegend },
    basis: 'DARS_LEGEND',
  },
  {
    id: 'dars-course-lists',
    title: 'Reading your audit: SELECT FROM and NOT FROM lists',
    keywords: ['select from', 'not from', 'course list', 'wildcard', 'xxx', '***', 'course range', 'any course'],
    summary: '"SELECT FROM" lists acceptable courses (wildcards and ranges allowed) and "NOT FROM" lists courses that won\'t be accepted into that section.',
    rules: [
      'SELECT FROM lists the courses that can satisfy a sub-requirement. Wildcards such as BIOU*** or FINA4XXX mean any matching course number, and ranges such as CHMU300 to 499 mean any course in that number range.',
      'NOT FROM lists courses that won\'t be accepted into that section.',
      'Once a course is taken, its number disappears from the list and appears with the courses taken; a list may vanish when no choices remain.',
      'Appearing in a list is necessary but not a guarantee: DARS decides where a course finally applies.',
    ],
    citation: { source: DARS_HELP, section: 'Course Lists', url: CATALOG_URLS.darsLegend },
    basis: 'DARS_LEGEND',
  },
];

/** One lookup entry per NUpath code so "what is DD?" resolves precisely. */
const NUPATH_CODE_POLICIES: PolicyEntry[] = NUPATH_ORDER.map((code) => {
  const attr = NUPATH_ATTRIBUTES[code];
  const rules = [
    `${attr.code} is NUpath requirement ${attr.requirement}: ${attr.name}.`,
    attr.description,
    attr.capped
      ? 'It is one of requirements 1–8, so a single course can count toward at most two of ND, EI, IC, FQ, SI, AD, DD, and ER.'
      : 'It is outside requirements 1–8, so the two-attribute cap does not apply to it.',
    attr.transferEligible
      ? 'Transfer or placement-test credit can meet it through the Northeastern equivalent (requirements 1–8 are limited to five via transfer/test credit).'
      : 'Transfer credit cannot meet it.',
    'Find sections that carry it with Banner "Browse Classes" (filter by NUpath attribute).',
  ];
  return {
    id: `nupath-${code.toLowerCase()}`,
    title: `NUpath ${code}: ${attr.name}`,
    keywords: [code.toLowerCase(), `nupath ${code.toLowerCase()}`, attr.shortName.toLowerCase(), attr.name.toLowerCase()],
    summary: `${code} (${attr.shortName}): ${attr.description}`,
    rules,
    citation: { source: UG_CATALOG, section: `NUpath Learning Goals — ${attr.name}`, url: CATALOG_URLS.nupath },
    basis: 'CATALOG' as const,
  };
});

export const POLICY_ENTRIES: readonly PolicyEntry[] = [...BASE_POLICIES, ...NUPATH_CODE_POLICIES];

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'do', 'does', 'i', 'my', 'me', 'can', 'how',
  'what', 'when', 'which', 'with', 'at', 'it', 'be', 'if', 'about', 'rule', 'rules', 'policy', 'northeastern', 'nu',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9>/.-]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function scoreEntry(entry: PolicyEntry, query: string, tokens: string[]): number {
  let score = 0;
  if (entry.id === query.trim().toLowerCase()) score += 100;
  const title = entry.title.toLowerCase();
  for (const keyword of entry.keywords) {
    const isPhrase = keyword.includes(' ');
    if (isPhrase && query.includes(keyword)) score += 8;
    else if (!isPhrase && tokens.includes(keyword)) score += 5;
  }
  for (const token of tokens) {
    if (title.includes(token)) score += 2;
    if (entry.keywords.some((k) => k.includes(token))) score += 1;
  }
  return score;
}

export interface PolicyLookupResult {
  query: string;
  matches: PolicyEntry[];
  otherTopics: string[];
}

/** Deterministic keyword retrieval over the policy entries. */
export function lookupNuPolicy(rawQuery: string, limit = 3): PolicyLookupResult {
  const query = rawQuery.toLowerCase().replace(/\s+/g, ' ').trim();
  const tokens = tokenize(query);
  const ranked = POLICY_ENTRIES.map((entry) => ({ entry, score: scoreEntry(entry, query, tokens) }))
    .filter((r) => r.score >= 4)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
  const matches = ranked.slice(0, limit).map((r) => r.entry);
  const matchedIds = new Set(matches.map((m) => m.id));
  return {
    query: rawQuery,
    matches,
    otherTopics: BASE_POLICIES.filter((p) => !matchedIds.has(p.id)).map((p) => p.id),
  };
}

export function getPolicyById(id: string): PolicyEntry | undefined {
  return POLICY_ENTRIES.find((p) => p.id === id);
}

/** Compact always-true reference injected into the system prompt. */
export const CORE_REFERENCE = [
  `Core reference (Undergraduate Catalog and myPAWS legend, reviewed ${CATALOG_LAST_REVIEWED}; use lookup_nu_policy for full rules and citations):`,
  '- Credit unit: semester hours (SH). Most courses are 4 SH; attached labs/recitations are commonly 1 SH.',
  '- Universitywide minimums: 128 SH total, 2.000 cumulative GPA, 64 SH earned at Northeastern. Programs can require more; the total-hours requirement on the student\'s audit wins.',
  '- Full-time = 12+ SH in a semester; the standard workload is 16 SH. Good standing: GPA 1.800+ each freshman-year semester, 2.000+ cumulative afterward, and 12+ SH earned in the semester just completed.',
  '- Class standing by earned SH: freshman <32, sophomore 32–63.99, junior 64–95.99, senior 96+.',
  '- NUpath: 11 requirements, 13 audit codes. ND, EI, IC, FQ, SI, AD, DD, ER are requirements 1–8 (one course counts toward at most two of these). Writing = WF, WD, and at least two WI courses in the major. EX = experience (usually co-op). CE = capstone in the major. WI, CE, and EX are not limited by the two-attribute cap. No S/U course can satisfy NUpath.',
  '- Transfer/AP/IB credit carries the NU equivalent\'s NUpath attributes for up to five of requirements 1–8; never CE, EX, WD, or WI.',
  '- Taking more than 4 SH while on full-time co-op requires a petition approved before the term.',
  '- DARS codes: OK complete; IP complete once in-progress work finishes; NO not complete (see "-" sub-sections); NA no longer needed (OR alternative satisfied); OPT optional. Course codes: RG registered/in progress; T transfer (no grade, no NU GPA); RP repeat that replaces the first attempt; >X earlier attempt with no credit; W withdrawn; I incomplete; NE not enrolled; Z pending grade.',
].join('\n');
