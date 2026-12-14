import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User.js';

interface AuthTokenPayload extends JwtPayload {
  userId?: unknown;
  tokenVersion?: unknown;
}

const TOKEN_COOKIE_NAME = 'token';

/** Resolve trimmed JWT signing secret from environment or return null when unset. */
export function resolveJwtSecret(): string | null {
  const secret = process.env.JWT_SECRET?.trim();
  return secret || null;
}

function clearStaleCookieIfNeeded(res: Response, usedCookieToken: boolean): void {
  if (!usedCookieToken) {
    return;
  }
  res.clearCookie(TOKEN_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

/** Verify JWT from Bearer header or httpOnly cookie and enforce DB tokenVersion revocation. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const jwtSecret = resolveJwtSecret();
  if (!jwtSecret) {
    next(new Error('JWT_SECRET is missing in environment'));
    return;
  }

  const authHeader = req.headers.authorization;
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader ?? '');
  const bearer = bearerMatch ? bearerMatch[1].trim() || undefined : undefined;
  const cookieToken =
    typeof req.cookies?.[TOKEN_COOKIE_NAME] === 'string' && req.cookies[TOKEN_COOKIE_NAME]
      ? req.cookies[TOKEN_COOKIE_NAME]
      : undefined;
  const token = bearer || cookieToken;
  const usedCookieToken = !bearer && Boolean(cookieToken);

  if (!token) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    return;
  }

  try {
    const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }) as AuthTokenPayload | string;
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.userId !== 'string' ||
      !mongoose.isValidObjectId(decoded.userId) ||
      typeof decoded.tokenVersion !== 'number' ||
      !Number.isInteger(decoded.tokenVersion)
    ) {
      clearStaleCookieIfNeeded(res, usedCookieToken);
      res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
      return;
    }

    const user = await User.findById(decoded.userId).select('name email tokenVersion createdAt');
    if (!user || user.tokenVersion !== decoded.tokenVersion) {
      clearStaleCookieIfNeeded(res, usedCookieToken);
      res.status(401).json({ error: { code: 'SESSION_REVOKED', message: 'Session expired or logged out' } });
      return;
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
    };
    next();
  } catch {
    clearStaleCookieIfNeeded(res, usedCookieToken);
    res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
  }
}

/** Reuse already-authenticated req.user from parent router, falling back to requireAuth. */
export function ensureAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.user) {
    next();
    return;
  }
  void requireAuth(req, res, next);
}
