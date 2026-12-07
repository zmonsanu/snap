import { Router, type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { createUrlsRepository, initUrlsSchema } from './urls.repository.js';
import { createUrlsService, type UrlsService } from './urls.service.js';
import type { UrlRecord } from './urls.repository.js';

function toDto(req: { protocol: string; get(name: string): string | undefined }, r: UrlRecord) {
  return {
    code: r.code,
    url: r.url,
    userId: r.userId,
    shortUrl: `${req.protocol}://${req.get('host')}/${r.code}`,
    createdAt: r.createdAt,
  };
}

/** Crea el servicio de URLs (y su tabla) sobre una base de datos. */
export function createUrlsModule(db: Database.Database, requireAuth: RequestHandler): { urlsRouter: Router; redirectRouter: Router } {
  initUrlsSchema(db);
  const service: UrlsService = createUrlsService(createUrlsRepository(db));

  const urlsRouter = Router();

  // Escritura: requiere autenticación. Lectura (GET) y redirect: públicos.
  urlsRouter.post('/', requireAuth, (req, res) => {
    const record = service.shorten(req.body?.url, req.user!.id, req.body?.alias);
    res.status(201).json(toDto(req, record));
  });

  urlsRouter.get('/', (req, res) => {
    res.json({ urls: service.list().map((r) => toDto(req, r)) });
  });

  urlsRouter.patch('/:code', requireAuth, (req, res) => {
    const { code } = req.params as { code: string };
    res.json(toDto(req, service.update(code, req.body?.url, req.user!.id)));
  });

  urlsRouter.delete('/:code', requireAuth, (req, res) => {
    const { code } = req.params as { code: string };
    service.remove(code, req.user!.id);
    res.status(204).end();
  });

  // GET /:code → redirección. Se monta en la raíz, tras el resto de rutas.
  const redirectRouter = Router();
  redirectRouter.get('/:code', (req, res) => {
    const record = service.resolve(req.params.code);
    // Solo las visitas GET cuentan (Express también enruta HEAD aquí). Un fallo al registrar
    // el click nunca debe impedir la redirección.
    if (req.method === 'GET') {
      try {
        service.recordClick(record.code);
      } catch (err) {
        console.error('No se pudo registrar el click', err);
      }
    }
    res.redirect(302, record.url);
  });

  return { urlsRouter, redirectRouter };
}
