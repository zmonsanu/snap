import type { RequestHandler } from 'express';

/**
 * Registra cada petición al terminar la respuesta: `GET /health → 200 (12ms)`.
 * Solo se loguea método y ruta (sin query string ni body, que pueden contener secretos).
 */
export const requestLogger: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint();
  const path = req.originalUrl.split('?')[0];

  res.on('finish', () => {
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    console.log(`${req.method} ${path} → ${res.statusCode} (${ms}ms)`);
  });

  next();
};
