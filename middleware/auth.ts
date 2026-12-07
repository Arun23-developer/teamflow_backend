import type { NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import User from '../models/User.js';

interface AuthTokenPayload extends JwtPayload {
  userId?: unknown;
  tokenVersion?: unknown;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : undefined;
    const cookieToken = typeof req.cookies?.token === 'string' ? req.cookies.token : undefined;
    const token = cookieToken || bearer;

    if (!token) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error('JWT_SECRET is missing in environment');
    }

    const decoded = jwt.verify(token, jwtSecret) as AuthTokenPayload | string;
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.userId !== 'string' ||
      typeof decoded.tokenVersion !== 'number'
    ) {
      res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
      return;
    }

    const user = await User.findById(decoded.userId).select('name email tokenVersion');
    if (!user || user.tokenVersion !== decoded.tokenVersion) {
      res.status(401).json({ error: { code: 'SESSION_REVOKED', message: 'Session expired or logged out' } });
      return;
    }

    req.user = { id: user._id.toString(), name: user.name, email: user.email };
    next();
  } catch {
    res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
  }
}
