import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { badRequest, conflict, unauthorized } from '../../shared/errors.js';
import type { AuthRepository, UserRecord } from './auth.repository.js';

export const TOKEN_TTL_SECONDS = 24 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_ROUNDS = 10;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELD_LENGTH = 254;
/** Hash de relleno: igualar el tiempo de login con email inexistente y con password erróneo. */
const DUMMY_HASH = bcrypt.hashSync('dummy-password', BCRYPT_ROUNDS);

export interface AuthOptions {
  readonly jwtSecret: string;
  /** Solo para tests; por defecto 10. */
  readonly bcryptRounds?: number;
}

/** Usuario sin datos sensibles (nunca incluye el hash). */
export interface PublicUser {
  readonly id: number;
  readonly email: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface AuthResult {
  readonly user: PublicUser;
  readonly token: string;
}

export interface AuthService {
  register(email: unknown, password: unknown, name: unknown): Promise<AuthResult>;
  login(email: unknown, password: unknown): Promise<AuthResult>;
}

export const toPublicUser = (u: UserRecord): PublicUser => ({ id: u.id, email: u.email, name: u.name, createdAt: u.createdAt });

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(`El campo "${field}" es obligatorio y debe ser una cadena`);
  }
  if (value.length > MAX_FIELD_LENGTH) throw badRequest(`El campo "${field}" es demasiado largo`);
  return value;
}

export function createAuthService(repo: AuthRepository, options: AuthOptions): AuthService {
  const rounds = options.bcryptRounds ?? BCRYPT_ROUNDS;
  const issue = (user: UserRecord): AuthResult => ({
    user: toPublicUser(user),
    token: jwt.sign({}, options.jwtSecret, { subject: String(user.id), expiresIn: TOKEN_TTL_SECONDS }),
  });

  return {
    async register(emailInput, passwordInput, nameInput) {
      const email = normalizeEmail(requireString(emailInput, 'email'));
      const password = requireString(passwordInput, 'password');
      const name = requireString(nameInput, 'name').trim();
      if (!EMAIL_PATTERN.test(email)) throw badRequest('El email no es válido');
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw badRequest(`El password debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
      }

      const user = repo.insert(email, await bcrypt.hash(password, rounds), name);
      if (!user) throw conflict('El email ya está registrado');
      return issue(user);
    },

    async login(emailInput, passwordInput) {
      const email = normalizeEmail(requireString(emailInput, 'email'));
      const password = requireString(passwordInput, 'password');

      const user = repo.findByEmail(email);
      const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !valid) throw unauthorized('Credenciales inválidas');
      return issue(user);
    },
  };
}
