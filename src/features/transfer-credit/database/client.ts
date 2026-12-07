/**
 * Talks to Northeastern's public Transfer Equivalency Database the same way its own web page does:
 * a form POST to TransferCreditEvaluatedStudent2.asp. No account or API key is involved.
 *
 *   SiteEntered=True                         → the Institution list
 *   SiteEntered=FICE  FICE=011210            → that school's Department and Course lists
 *   SiteEntered=TSeg  FICE=011210 tseg=ECO   → the results table for one department
 *
 * The site sits behind a firewall, so requests go one at a time with a pause between them, and a
 * "Request Rejected" page is reported as BLOCKED instead of being retried. This runs on the
 * student's own computer (the Next.js server), not in the browser.
 */
import { isRejectedPage, isTransferCreditPage } from '@/features/transfer-credit/database/parse';

/** The form the data comes from; it is also the page students open to browse it, so answers link to it. */
export const TRANSFER_DB_URL = 'https://ugadmissions.northeastern.edu/transfercredit/TransferCreditEvaluatedStudent2.asp';

export type TransferDbProblem = 'OFFLINE' | 'BLOCKED' | 'TIMEOUT' | 'UNEXPECTED_PAGE' | 'HTTP_ERROR' | 'STOPPED';

export class TransferDbError extends Error {
  constructor(
    readonly problem: TransferDbProblem,
    message: string,
  ) {
    super(message);
    this.name = 'TransferDbError';
  }
}

export interface TransferDbClientOptions {
  /** Defaults to the live site; TRANSFER_DB_URL overrides it. */
  url?: string;
  fetchImpl?: typeof fetch;
  /** Pause between requests in ms (TRANSFER_DB_MIN_INTERVAL_MS, default 800). */
  minIntervalMs?: number;
  timeoutMs?: number;
  userAgent?: string;
}

export interface TransferDbClient {
  /** Raw HTML for a form post. */
  post(fields: Record<string, string>, signal?: AbortSignal): Promise<string>;
  /** How many requests this client has sent (the importer reports it). */
  readonly requestCount: number;
}

const intFromEnv = (raw: string | undefined, fallback: number) => {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function createTransferDbClient(options: TransferDbClientOptions = {}): TransferDbClient {
  const url = options.url ?? (process.env.TRANSFER_DB_URL?.trim() || TRANSFER_DB_URL);
  const fetchImpl = options.fetchImpl ?? fetch;
  const minInterval = options.minIntervalMs ?? intFromEnv(process.env.TRANSFER_DB_MIN_INTERVAL_MS, 800);
  // Big departments (IB lists every language and literature exam) can take NEU's server over 20 s.
  const timeoutMs = options.timeoutMs ?? intFromEnv(process.env.TRANSFER_DB_TIMEOUT_MS, 45_000);
  const userAgent =
    options.userAgent ?? (process.env.TRANSFER_DB_USER_AGENT?.trim() || 'Mozilla/5.0 (compatible; AskAnAdvisor/1.0; Northeastern student prototype; transfer credit lookup)');
  const cookies = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastSent = 0;
  let count = 0;

  async function send(fields: Record<string, string>, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw new TransferDbError('STOPPED', 'Stopped.');
    const wait = lastSent + minInterval - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSent = Date.now();
    count += 1;
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': userAgent,
          Accept: 'text/html',
          ...(cookies.size ? { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        },
        body: new URLSearchParams(fields).toString(),
        signal: combined,
        redirect: 'follow',
      });
    } catch (error) {
      if (signal?.aborted) throw new TransferDbError('STOPPED', 'Stopped.');
      if (timeout.aborted) throw new TransferDbError('TIMEOUT', `Northeastern's transfer database didn't answer within ${Math.round(timeoutMs / 1000)} seconds.`);
      const detail = error instanceof Error ? error.message : String(error);
      throw new TransferDbError('OFFLINE', `Couldn't reach Northeastern's transfer database (${detail}). Check the internet connection on this computer.`);
    }
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const html = await res.text();
    if (isRejectedPage(html)) {
      throw new TransferDbError('BLOCKED', "Northeastern's website firewall turned this request away. Wait a while before trying again, or look the course up at the database page yourself.");
    }
    if (!res.ok) throw new TransferDbError('HTTP_ERROR', `Northeastern's transfer database returned an error (HTTP ${res.status}).`);
    if (!isTransferCreditPage(html)) throw new TransferDbError('UNEXPECTED_PAGE', "Northeastern's transfer database returned a page this app doesn't recognize; the site may have changed.");
    return html;
  }

  return {
    post(fields, signal) {
      const next = queue.then(() => send(fields, signal));
      queue = next.catch(() => undefined);
      return next;
    },
    get requestCount() {
      return count;
    },
  };
}

/** Form fields for each step of the page. */
export const forms = {
  institutions: () => ({ SiteEntered: 'True' }),
  school: (code: string) => ({ SiteEntered: 'FICE', FICE: code, tseg: '', TransferCourse: '' }),
  department: (code: string, department: string) => ({ SiteEntered: 'TSeg', FICE: code, tseg: department, TransferCourse: '' }),
};
