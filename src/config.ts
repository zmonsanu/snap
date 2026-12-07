export type Environment = 'development' | 'production';

export interface Config {
  readonly port: number;
  readonly env: Environment;
  readonly dbFile: string;
  readonly jwtSecret: string;
}

type Env = Record<string, string | undefined>;

/** Variables que deben estar definidas explícitamente en producción. */
const REQUIRED_IN_PRODUCTION = ['DATABASE_FILE', 'JWT_SECRET'] as const;

/** Secreto solo para desarrollo/tests; en producción JWT_SECRET es obligatorio. */
const DEV_JWT_SECRET = 'dev-only-insecure-secret';

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 3000;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Configuración inválida: PORT debe ser un entero entre 1 y 65535 (recibido "${raw}")`);
  }
  return port;
}

/** Construye la configuración a partir de un entorno dado. Lanza si es inválida. */
export function loadConfig(env: Env = process.env): Config {
  const environment: Environment = env.NODE_ENV === 'production' ? 'production' : 'development';

  if (environment === 'production') {
    const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name]);
    if (missing.length > 0) {
      throw new Error(`Configuración inválida: faltan variables de entorno obligatorias en producción: ${missing.join(', ')}`);
    }
  }

  return Object.freeze({
    port: parsePort(env.PORT),
    env: environment,
    dbFile: env.DATABASE_FILE || 'snap.db',
    jwtSecret: env.JWT_SECRET || DEV_JWT_SECRET,
  });
}

/** Configuración de la aplicación, validada al importar el módulo (arranque). */
export const config: Config = loadConfig();
