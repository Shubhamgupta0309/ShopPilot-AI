import jwt, { type SignOptions } from 'jsonwebtoken';
import { UnauthorizedError } from './errors.js';

export interface UserAccessTokenPayload {
  sub: string;
  email: string;
  isSuperAdmin: boolean;
  type: 'user_access';
}

export interface CustomerAccessTokenPayload {
  sub: string;
  tenantId: string;
  email: string;
  type: 'customer_access';
}

export function signJwt(
  payload: object,
  secret: string,
  expiresIn: SignOptions['expiresIn']
): string {
  return jwt.sign(payload, secret, { expiresIn });
}

export function verifyJwt<T extends object>(token: string, secret: string): T {
  try {
    return jwt.verify(token, secret) as T;
  } catch {
    throw new UnauthorizedError('Invalid or expired token');
  }
}
