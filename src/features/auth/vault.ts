/**
 * Encrypts saved audits and chats before they go into the database, so the database file alone
 * shows only emails, ids and dates. Uses AES-256-GCM with a key derived from AUTH_SECRET: change
 * AUTH_SECRET and saved data can no longer be read (it shows as unreadable instead).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';
let cached: { secret: string; key: Buffer } | null = null;

function key(): Buffer {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) throw new Error('AUTH_SECRET is not set, so saved data cannot be encrypted.');
  if (cached?.secret !== secret) {
    cached = { secret, key: Buffer.from(hkdfSync('sha256', secret, 'ask-an-advisor saved data', VERSION, 32)) };
  }
  return cached.key;
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

/** Returns null if the text was changed or sealed with a different AUTH_SECRET. */
export function open(sealed: string): string | null {
  if (!sealed.startsWith(`${VERSION}:`)) return null;
  try {
    const raw = Buffer.from(sealed.slice(VERSION.length + 1), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export const sealJson = (value: unknown): string => seal(JSON.stringify(value));

export function openJson<T>(sealed: string | null | undefined): T | null {
  if (!sealed) return null;
  const text = open(sealed);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
