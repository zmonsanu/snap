import { Router, type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { createDashboardRepository } from './dashboard.repository.js';
import { createDashboardService, parseDashboardQuery } from './dashboard.service.js';

/** GET /dashboard (protegido): vista general de las URLs del usuario autenticado. */
export function createDashboardRouter(
  db: Database.Database,
  requireAuth: RequestHandler,
  now: () => Date = () => new Date(),
): Router {
  const service = createDashboardService(createDashboardRepository(db), now);
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const dashboard = service.get(req.user!.id, parseDashboardQuery(req.query));
    const base = `${req.protocol}://${req.get('host')}`;
    res.json({
      ...dashboard,
      urls: {
        ...dashboard.urls,
        items: dashboard.urls.items.map((u) => ({ ...u, shortUrl: `${base}/${u.code}` })),
      },
    });
  });

  return router;
}
