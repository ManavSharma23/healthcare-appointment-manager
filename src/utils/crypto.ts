import crypto from 'node:crypto';
import { getTokenEncryptionKey } from '../config/env';

/**
 * Constant-time string comparison resistant to timing side-channel attacks.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Encrypt sensitive strings (e.g., OAuth tokens) at rest using AES-256-GCM.
 * Stored format: v1:<ivHex>:<authTagHex>:<ciphertextHex>
 */
export function encryptSecret(plaintext: string): string {
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored.startsWith('v1:')) {
    return stored;
  }
  const parts = stored.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted token format');
  }
  const [, ivHex, authTagHex, dataHex] = parts;
  const key = getTokenEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDoctorDisplayName(name: string): string {
  const trimmed = name.trim();
  if (/^dr\.?\s+/i.test(trimmed)) {
    return `Dr. ${trimmed.replace(/^dr\.?\s+/i, '').trim()}`;
  }
  return `Dr. ${trimmed}`;
}

export function stripDoctorPrefix(name: string): string {
  return name
    .trim()
    .replace(/^dr\.?\s+/i, '')
    .trim();
}
