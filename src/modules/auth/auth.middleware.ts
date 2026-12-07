import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { unauthorized } from '../../shared/errors.js';
import type { AuthRepository } from './auth.repository.js';
import { toPublicUser, type PublicUser } from './auth.service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Usuario autenticado; solo definido tras pasar por `requireAuth`. */
      user?: PublicUser;
    }
  }
}

/** Extrae el token de `Authorization: Bearer <token>`; `undefined` si falta o tiene otro formato. */
function extractBearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer +(\S+)$/i.exec(header ?? '');
  return match?.[1];
}

/**
 * Exige un JWT válido en `Authorization: Bearer ...` y adjunta el usuario a `req.user`.
 * Responde 401 si falta, está malformado, expirado, firmado con otro secreto o el usuario ya no existe.
 */
export function createRequireAuth(repo: AuthRepository, jwtSecret: string): RequestHandler {
  return (req, _res, next) => {
    const token = extractBearerToken(req.get('authorization'));
    if (!token) throw unauthorized('Falta el token de autenticación');

    let subject: string | undefined;
    try {
      subject = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }).sub as string | undefined;
    } catch (err) {
      throw unauthorized(err instanceof jwt.TokenExpiredError ? 'El token ha expirado' : 'Token inválido');
    }

    const id = Number(subject);
    const user = Number.isInteger(id) ? repo.findById(id) : undefined;
    if (!user) throw unauthorized('Token inválido');

    req.user = toPublicUser(user);
    next();
  };
}
