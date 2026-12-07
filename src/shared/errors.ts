export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = 'error',
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const notFound = (message = 'Recurso no encontrado') => new HttpError(404, message, 'not_found');
export const badRequest = (message = 'Petición inválida') => new HttpError(400, message, 'bad_request');
export const unauthorized = (message = 'No autorizado') => new HttpError(401, message, 'unauthorized');
export const conflict = (message = 'Conflicto') => new HttpError(409, message, 'conflict');
export const forbidden = (message = 'Acceso prohibido') => new HttpError(403, message, 'forbidden');
