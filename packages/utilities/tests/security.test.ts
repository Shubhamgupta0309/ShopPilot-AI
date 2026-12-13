import { describe, it, expect } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  signHmacSignature,
  verifyHmacSignature,
  encryptSecretJson,
  decryptSecretJson,
  signJwt,
  verifyJwt,
  redactSensitive,
} from '../src/index.js';

describe('Security & utility primitives', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('StrongPass!2026');
    expect(hash).toContain('$argon2id$');
    expect(await verifyPassword(hash, 'StrongPass!2026')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPass')).toBe(false);
  });

  it('verifies HMAC signatures in constant time', () => {
    const payload = JSON.stringify({ event: 'payment.succeeded', amount: 129900 });
    const secret = 'test-webhook-secret';
    const sig = signHmacSignature(payload, secret);
    expect(verifyHmacSignature(payload, sig, secret)).toBe(true);
    expect(verifyHmacSignature(payload, sig, 'wrong-secret')).toBe(false);
    expect(verifyHmacSignature(payload + 'tamper', sig, secret)).toBe(false);
  });

  it('encrypts and decrypts integration secrets with AES-256-GCM', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const secrets = { apiKey: 'rzp_test_123', apiSecret: 'top_secret' };
    const encrypted = encryptSecretJson(secrets, key);
    expect(encrypted).not.toContain('top_secret');
    expect(decryptSecretJson(encrypted, key)).toEqual(secrets);
  });

  it('signs and verifies JWT tokens', () => {
    const token = signJwt({ sub: 'user-1', isSuperAdmin: false }, 'jwt-secret-123', '1h');
    const decoded = verifyJwt<{ sub: string; isSuperAdmin: boolean }>(token, 'jwt-secret-123');
    expect(decoded.sub).toBe('user-1');
    expect(() => verifyJwt(token, 'bad-secret')).toThrow();
  });

  it('redacts sensitive keys from log metadata', () => {
    const sanitized = redactSensitive({
      user: 'riya@stylekart.in',
      password: 'secret',
      nested: { apiKey: 'sk-ant-123', ok: true },
    });
    expect(sanitized).toEqual({
      user: 'riya@stylekart.in',
      password: '[REDACTED]',
      nested: { apiKey: '[REDACTED]', ok: true },
    });
  });
});
