import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError, notFound } from './errors.js';

/** Ruta no encontrada: delega en el manejador de errores. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`Ruta no encontrada: ${req.method} ${req.path}`));
};

/** Manejador global de errores (Express 5 también captura rechazos async). */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  let status = 500;
  let code = 'internal_error';
  let message = 'Error interno del servidor';

  if (err instanceof HttpError) {
    ({ status, code } = err);
    message = err.message;
  } else if (err instanceof SyntaxError && 'body' in err) {
    // JSON malformado en express.json()
    status = 400;
    code = 'invalid_json';
    message = 'El cuerpo de la petición no es JSON válido';
  } else if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    // Errores de body-parser (p. ej. 413 payload demasiado grande)
    status = err.status;
    code = 'bad_request';
    message = 'Petición inválida';
  }

  if (status >= 500) console.error(err);

  const body: { code: string; message: string; detail?: string } = { code, message };
  // Solo fuera de producción se expone el mensaje interno del error.
  if (status >= 500 && process.env.NODE_ENV !== 'production' && err instanceof Error) {
    body.detail = err.message;
  }

  res.status(status).json({ error: body });
};
