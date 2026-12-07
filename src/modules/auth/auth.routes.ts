import { Router } from 'express';
import type Database from 'better-sqlite3';
import { createAuthRepository } from './auth.repository.js';
import { createAuthService } from './auth.service.js';

/** Rutas de autenticación. La tabla `users` la crea `openDatabase`. */
export function createAuthRouter(db: Database.Database, jwtSecret: string): Router {
  const service = createAuthService(createAuthRepository(db), { jwtSecret });
  const router = Router();

  router.post('/register', async (req, res) => {
    const { email, password, name } = req.body ?? {};
    res.status(201).json(await service.register(email, password, name));
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    res.json(await service.login(email, password));
  });

  return router;
}
