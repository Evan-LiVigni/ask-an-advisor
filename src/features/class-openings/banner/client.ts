/**
 * Talks to Northeastern's public Banner class search, the same one behind "Browse Classes" in
 * Student Hub. No account is involved; Banner only needs a session that has picked a term:
 *
 *   POST /term/search?mode=search  term=202730        → session cookies (JSESSIONID, nubanner-cookie)
 *   POST /classSearch/resetDataForm                     → forget the previous search in this session
 *   GET  /searchResults/searchResults?txt_term=202730&txt_subjectcoursecombo=FINA3301,ECON1116&…
 *
 * A Banner session remembers its last search, so each session runs one request at a time. A small
 * pool (two sessions per term by default) keeps big lookups quick without crowding the server.
 * This runs on the Next.js server (the student's own computer), never in the browser.
 */

export const BANNER_BASE_URL = 'https://nubanner.neu.edu/StudentRegistrationSsb/ssb';

export type BannerProblem = 'OFFLINE' | 'TIMEOUT' | 'HTTP_ERROR' | 'UNEXPECTED' | 'STOPPED';

export class BannerError extends Error {
  constructor(
    readonly problem: BannerProblem,
    message: string,
  ) {
    super(message);
    this.name = 'BannerError';
  }
}

export interface BannerClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Sessions per term that may run at once (BANNER_MAX_SESSIONS, default 2). */
  maxSessions?: number;
  /** A session older than this is replaced before its next search (default 10 minutes). */
  sessionTtlMs?: number;
  /** Pause between requests on one session (default 120 ms). */
  minIntervalMs?: number;
  userAgent?: string;
  now?: () => number;
}

export interface BannerSearchResult {
  rows: unknown[];
  totalCount: number;
}

export interface BannerClient {
  terms(signal?: AbortSignal): Promise<unknown[]>;
  /** One class search; `params` are Banner's txt_* filters. Follows pages up to `maxRows`. */
  search(term: string, params: Record<string, string>, opts?: { signal?: AbortSignal; maxRows?: number }): Promise<BannerSearchResult>;
  /** Subjects for a term (code and name), for reading prerequisite tables that print subject names. */
  subjects(term: string, signal?: AbortSignal): Promise<unknown[]>;
  /** One section's prerequisite and restriction popups, as HTML. */
  sectionDetails(term: string, crn: string, signal?: AbortSignal): Promise<{ prerequisites: string; restrictions: string }>;
  readonly requestCount: number;
}

interface Session {
  cookies: Map<string, string>;
  ready: boolean;
  createdAt: number;
  queue: Promise<unknown>;
  pending: number;
  lastSent: number;
}

const PAGE_SIZE = 500;

const intFromEnv = (raw: string | undefined, fallback: number) => {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

function readSetCookies(res: Response, into: Map<string, string>): void {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const lines = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  for (const line of lines) {
    const pair = line.split(';')[0]?.trim();
    const eq = pair?.indexOf('=') ?? -1;
    if (pair && eq > 0) into.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
}

export function createBannerClient(options: BannerClientOptions = {}): BannerClient {
  const base = (options.baseUrl ?? (process.env.BANNER_URL?.trim() || BANNER_BASE_URL)).replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const maxSessions = options.maxSessions ?? intFromEnv(process.env.BANNER_MAX_SESSIONS, 2);
  const ttl = options.sessionTtlMs ?? 10 * 60_000;
  const minInterval = options.minIntervalMs ?? 120;
  const now = options.now ?? Date.now;
  const userAgent = options.userAgent ?? 'Mozilla/5.0 (compatible; AskAnAdvisor/1.0; Northeastern student prototype; class openings)';
  const pools = new Map<string, Session[]>();
  let count = 0;

  async function request(session: Session | null, path: string, init: { method?: string; body?: string; signal?: AbortSignal; text?: boolean }): Promise<unknown> {
    if (init.signal?.aborted) throw new BannerError('STOPPED', 'Stopped.');
    if (session) {
      const wait = session.lastSent + minInterval - now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      session.lastSent = now();
    }
    count += 1;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'User-Agent': userAgent,
          'X-Requested-With': 'XMLHttpRequest',
          ...(init.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {}),
          ...(session?.cookies.size ? { Cookie: [...session.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        },
        body: init.body,
        signal,
        redirect: 'manual',
      });
    } catch (error) {
      if (init.signal?.aborted) throw new BannerError('STOPPED', 'Stopped.');
      if (timeout.aborted) throw new BannerError('TIMEOUT', "Northeastern's class search took too long to answer.");
      throw new BannerError('OFFLINE', `Northeastern's class search couldn't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (session) readSetCookies(res, session.cookies);
    if (res.status >= 300 && res.status < 400) throw new BannerError('UNEXPECTED', "Northeastern's class search redirected to a sign-in page.");
    if (!res.ok) throw new BannerError('HTTP_ERROR', `Northeastern's class search answered with HTTP ${res.status}.`);
    const text = await res.text();
    if (init.text) return text;
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new BannerError('UNEXPECTED', "Northeastern's class search sent back a page instead of data.");
    }
  }

  async function prepare(session: Session, term: string, signal?: AbortSignal): Promise<void> {
    if (session.ready && now() - session.createdAt < ttl) return;
    session.cookies.clear();
    session.createdAt = now();
    await request(session, '/term/search?mode=search', {
      method: 'POST',
      body: new URLSearchParams({ term, studyPath: '', studyPathText: '', startDatepicker: '', endDatepicker: '' }).toString(),
      signal,
    });
    session.ready = true;
  }

  async function runSearch(session: Session, term: string, params: Record<string, string>, maxRows: number, signal?: AbortSignal): Promise<BannerSearchResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await prepare(session, term, signal);
      const rows: unknown[] = [];
      let total = 0;
      let ok = true;
      await request(session, '/classSearch/resetDataForm', { method: 'POST', body: '', signal });
      for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
        const query = new URLSearchParams({
          txt_term: term,
          ...params,
          startDatepicker: '',
          endDatepicker: '',
          pageOffset: String(offset),
          pageMaxSize: String(Math.min(PAGE_SIZE, maxRows - offset)),
          sortColumn: 'subjectDescription',
          sortDirection: 'asc',
        });
        const body = (await request(session, `/searchResults/searchResults?${query}`, { signal })) as Record<string, unknown> | null;
        if (!body || body.success !== true || !Array.isArray(body.data)) {
          ok = false;
          break;
        }
        rows.push(...body.data);
        total = typeof body.totalCount === 'number' ? body.totalCount : rows.length;
        if (rows.length >= total || body.data.length === 0) break;
      }
      if (ok) return { rows, totalCount: total };
      session.ready = false; // the session lost its term; start a fresh one and try once more
    }
    throw new BannerError('UNEXPECTED', "Northeastern's class search didn't accept the search.");
  }

  function pickSession(term: string): Session {
    const pool = pools.get(term) ?? [];
    pools.set(term, pool);
    const idle = pool.find((s) => s.pending === 0);
    if (idle) return idle;
    if (pool.length < maxSessions) {
      const fresh: Session = { cookies: new Map(), ready: false, createdAt: 0, queue: Promise.resolve(), pending: 0, lastSent: 0 };
      pool.push(fresh);
      return fresh;
    }
    return pool.reduce((a, b) => (b.pending < a.pending ? b : a));
  }

  /** Runs one job on a session's queue, so a session never sends two requests at once. */
  function onSession<T>(term: string, job: (session: Session) => Promise<T>): Promise<T> {
    const session = pickSession(term);
    session.pending += 1;
    // The count drops before the caller sees the result, so a follow-up job reuses this idle session.
    const run = session.queue
      .then(() => job(session))
      .finally(() => {
        session.pending -= 1;
      });
    session.queue = run.catch(() => undefined);
    return run;
  }

  return {
    get requestCount() {
      return count;
    },
    async terms(signal) {
      const body = await request(null, '/classSearch/getTerms?offset=1&max=30&searchTerm=', { signal });
      if (!Array.isArray(body)) throw new BannerError('UNEXPECTED', "Northeastern's class search didn't list any terms.");
      return body;
    },
    search(term, params, opts = {}) {
      return onSession(term, (session) => runSearch(session, term, params, opts.maxRows ?? 2000, opts.signal));
    },
    async subjects(term, signal) {
      const body = await request(null, `/classSearch/get_subject?${new URLSearchParams({ searchTerm: '', term, offset: '1', max: '500' })}`, { signal });
      if (!Array.isArray(body)) throw new BannerError('UNEXPECTED', "Northeastern's class search didn't list any subjects.");
      return body;
    },
    sectionDetails(term, crn, signal) {
      return onSession(term, async (session) => {
        await prepare(session, term, signal);
        const body = new URLSearchParams({ term, courseReferenceNumber: crn }).toString();
        const prerequisites = (await request(session, '/searchResults/getSectionPrerequisites', { method: 'POST', body, signal, text: true })) as string;
        const restrictions = (await request(session, '/searchResults/getRestrictions', { method: 'POST', body, signal, text: true })) as string;
        return { prerequisites, restrictions };
      });
    },
  };
}
