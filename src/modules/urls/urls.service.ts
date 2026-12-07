import { randomInt } from 'node:crypto';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import type { UrlRecord, UrlsRepository } from './urls.repository.js';

export const CODE_LENGTH = 7;
/** Códigos generados automáticamente. */
export const CODE_PATTERN = /^[0-9A-Za-z]{7}$/;
/** Alias personalizados (y, por tanto, cualquier código válido: los generados también encajan). */
export const ALIAS_PATTERN = /^[0-9A-Za-z_-]{3,32}$/;
/**
 * Alias prohibidos: son el primer segmento de rutas reales (API, documentación, archivos estáticos)
 * y quedarían ocultos por ellas, o están reservados para futuras rutas.
 */
export const RESERVED_ALIASES: readonly string[] = ['auth', 'urls', 'dashboard', 'health', 'docs', 'css', 'js', 'api', 'admin'];
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MAX_URL_LENGTH = 2048;
const MAX_ATTEMPTS = 5;

/** Genera un código aleatorio criptográficamente seguro (base62). */
export function generateCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** Valida un alias opcional. `undefined`, `null` o cadena vacía significan "sin alias" (código aleatorio). */
export function parseAlias(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'string') throw badRequest('El campo "alias" debe ser una cadena');
  const alias = input.trim();
  if (alias === '') return undefined;
  if (!ALIAS_PATTERN.test(alias)) {
    throw badRequest('El alias debe tener entre 3 y 32 caracteres: letras, números, guion (-) o guion bajo (_)');
  }
  if (RESERVED_ALIASES.includes(alias.toLowerCase())) throw badRequest('Ese alias está reservado, elige otro');
  return alias;
}

/** Valida y normaliza una URL http(s). Lanza `HttpError` 400 si no es válida. */
export function parseTargetUrl(input: unknown): string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw badRequest('El campo "url" es obligatorio y debe ser una cadena');
  }
  const raw = input.trim();
  if (raw.length > MAX_URL_LENGTH) throw badRequest(`La URL no puede superar ${MAX_URL_LENGTH} caracteres`);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw badRequest('La URL no es válida');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badRequest('Solo se admiten URLs http o https');
  }
  return parsed.href;
}

export interface UrlsService {
  /** Con `alias` usa ese código (409 si ya existe); sin él, genera uno aleatorio. */
  shorten(input: unknown, userId: number, alias?: unknown): UrlRecord;
  resolve(code: string): UrlRecord;
  list(): UrlRecord[];
  /** Registra una visita a un código existente. */
  recordClick(code: string): void;
  /** Cambia el destino de una URL propia (el código se mantiene): 404 si no existe, 403 si es ajena. */
  update(code: string, input: unknown, userId: number): UrlRecord;
  /** Borra una URL propia: 404 si no existe, 403 si pertenece a otro usuario. */
  remove(code: string, userId: number): void;
}

export function createUrlsService(
  repo: UrlsRepository,
  newCode: () => string = generateCode,
): UrlsService {
  return {
    shorten(input, userId, aliasInput) {
      const url = parseTargetUrl(input);
      const alias = parseAlias(aliasInput);
      if (alias !== undefined) {
        const record = repo.insert(alias, url, userId);
        if (!record) throw conflict('Ese alias ya está en uso');
        return record;
      }
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const record = repo.insert(newCode(), url, userId);
        if (record) return record;
      }
      throw new Error('No se pudo generar un código único');
    },
    resolve(code) {
      const record = ALIAS_PATTERN.test(code) ? repo.findByCode(code) : undefined;
      if (!record) throw notFound('Código no encontrado');
      return record;
    },
    list: () => repo.list(),
    recordClick: (code) => repo.recordClick(code),
    update(code, input, userId) {
      const record = ALIAS_PATTERN.test(code) ? repo.findByCode(code) : undefined;
      if (!record) throw notFound('Código no encontrado');
      if (record.userId !== userId) throw forbidden('No puedes modificar una URL que no es tuya');
      const updated = repo.updateUrl(code, parseTargetUrl(input));
      if (!updated) throw notFound('Código no encontrado');
      return updated;
    },
    remove(code, userId) {
      const record = ALIAS_PATTERN.test(code) ? repo.findByCode(code) : undefined;
      if (!record) throw notFound('Código no encontrado');
      if (record.userId !== userId) throw forbidden('No puedes borrar una URL que no es tuya');
      repo.delete(code);
    },
  };
}
