import type { Request, Response, NextFunction } from 'express';
import { verifySessionToken, type SessionAuthProvider } from '../server/auth/session.ts';

export interface AuthenticatedPrincipal {
  uid: string;
  username: string;
  email: string;
  name: string;
  authProvider: SessionAuthProvider;
  jti: string;
  exp: number;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedPrincipal;
}

export const requireAuth = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty bearer token' });
    return;
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
    return;
  }

  req.user = {
    uid: payload.uid,
    username: payload.username,
    email: payload.email,
    name: payload.name,
    authProvider: payload.authProvider,
    jti: payload.jti,
    exp: payload.exp,
  };
  next();
};
