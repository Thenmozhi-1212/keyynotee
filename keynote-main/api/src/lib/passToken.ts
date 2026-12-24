// What is inside the QR: not the guest's name or phone, but a short signed token
// "pass code . version . signature" (guide B7). The signature is HMAC-SHA256 with a server secret.
// Reissuing a pass raises the version, so the old QR stops working.
import { createHmac, timingSafeEqual } from 'node:crypto';

const sign = (secret: string, eventId: string, passCode: string, version: number) =>
  createHmac('sha256', secret).update(`${eventId}|${passCode}|${version}`).digest('base64url');

export function makePassToken(secret: string, eventId: string, passCode: string, version: number): string {
  return `${passCode}.${version}.${sign(secret, eventId, passCode, version)}`;
}

/** The pass code and version if the signature is right; null if the token was changed or is not ours. */
export function readPassToken(secret: string, eventId: string, token: string): { passCode: string; version: number } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [passCode, v, sig] = parts;
  const version = Number(v);
  if (!passCode || !Number.isInteger(version) || version < 1) return null;
  const expected = Buffer.from(sign(secret, eventId, passCode, version));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { passCode, version };
}
