import path from 'node:path';
import express from 'express';
import type Database from 'better-sqlite3';
import { healthRouter } from './modules/health/health.routes.js';
import { createDocsRouter } from './modules/docs/docs.routes.js';
import { createDashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { createRequireAuth } from './modules/auth/auth.middleware.js';
import { createAuthRepository } from './modules/auth/auth.repository.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createUrlsModule } from './modules/urls/urls.routes.js';
import { config } from './config.js';
import { openDatabase } from './shared/db.js';
import { requestLogger } from './shared/request-logger.js';
import { errorHandler, notFoundHandler } from './shared/error-handler.js';

/** `db` es inyectable; por defecto, una base en memoria (tests). El servidor pasa la real. */
export function createApp(db: Database.Database = openDatabase(':memory:')): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Interfaz web estática (sin log por asset). Funciona igual desde src/ (tsx) y dist/ (compilado).
  app.use(express.static(path.join(import.meta.dirname, '..', 'public')));
  app.use(requestLogger);
  app.use(express.json());

  const requireAuth = createRequireAuth(createAuthRepository(db), config.jwtSecret);
  // El módulo de URLs crea las tablas `urls` y `clicks`, que el dashboard necesita.
  const { urlsRouter, redirectRouter } = createUrlsModule(db, requireAuth);

  // La documentación va antes del redirect `/:code` para que no se interprete como un código.
  app.use(createDocsRouter());
  app.use('/health', healthRouter);
  app.use('/auth', createAuthRouter(db, config.jwtSecret));
  app.use('/urls', urlsRouter);
  app.use('/dashboard', createDashboardRouter(db, requireAuth));
  app.use(redirectRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

