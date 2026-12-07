import { badRequest } from '../../shared/errors.js';
import type { DashboardRepository, UrlPerformanceRow } from './dashboard.repository.js';

export const ALLOWED_DAYS = [7, 30, 90] as const;
export const DEFAULT_DAYS = 30;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DashboardQuery {
  readonly days: number;
  readonly limit: number;
  readonly offset: number;
}

export interface Dashboard {
  period: { days: number; from: string; to: string };
  totals: { urls: number; clicks: number; urlsWithoutClicks: number; avgClicksPerUrl: number };
  trend: {
    clicks: number;
    previousClicks: number;
    change: number;
    changePercent: number | null;
    daily: { date: string; clicks: number }[];
  };
  urls: { total: number; limit: number; offset: number; items: UrlPerformanceRow[] };
}

export interface DashboardService {
  get(userId: number, query: DashboardQuery): Dashboard;
}

/** Entero decimal estricto (rechaza "", "1.5", "1e2", "-1"...). `undefined` → valor por defecto. */
function parseIntParam(raw: unknown, name: string, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw)) throw badRequest(`El parámetro "${name}" debe ser un entero no negativo`);
  return Number(raw);
}

/** Valida los parámetros de la query string del endpoint. */
export function parseDashboardQuery(query: Record<string, unknown>): DashboardQuery {
  const days = parseIntParam(query.days, 'days', DEFAULT_DAYS);
  if (!(ALLOWED_DAYS as readonly number[]).includes(days)) {
    throw badRequest(`El parámetro "days" debe ser uno de: ${ALLOWED_DAYS.join(', ')}`);
  }
  const limit = parseIntParam(query.limit, 'limit', DEFAULT_LIMIT);
  if (limit < 1 || limit > MAX_LIMIT) throw badRequest(`El parámetro "limit" debe estar entre 1 y ${MAX_LIMIT}`);
  const offset = parseIntParam(query.offset, 'offset', 0);
  return { days, limit, offset };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Los periodos se alinean a días UTC: el actual son los últimos `days` días naturales incluido hoy
 * (hoy, parcial) y el anterior los `days` días inmediatamente previos.
 */
export function createDashboardService(repo: DashboardRepository, now: () => Date = () => new Date()): DashboardService {
  return {
    get(userId, { days, limit, offset }) {
      const today = new Date(now());
      const todayMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
      const currentStartMs = todayMs - (days - 1) * DAY_MS;
      const currentStart = new Date(currentStartMs).toISOString();
      const previousStart = new Date(currentStartMs - days * DAY_MS).toISOString();

      const totals = repo.totals(userId);
      const { current, previous } = repo.periodClicks(userId, previousStart, currentStart);
      const byDay = new Map(repo.dailyClicks(userId, currentStart).map((d) => [d.day, d.clicks]));
      const daily = Array.from({ length: days }, (_, i) => {
        const date = isoDate(currentStartMs + i * DAY_MS);
        return { date, clicks: byDay.get(date) ?? 0 };
      });

      return {
        period: { days, from: isoDate(currentStartMs), to: isoDate(todayMs) },
        totals: {
          ...totals,
          avgClicksPerUrl: totals.urls === 0 ? 0 : round1(totals.clicks / totals.urls),
        },
        trend: {
          clicks: current,
          previousClicks: previous,
          change: current - previous,
          changePercent: previous === 0 ? null : round1(((current - previous) / previous) * 100),
          daily,
        },
        urls: { total: totals.urls, limit, offset, items: repo.urlPerformance(userId, currentStart, limit, offset) },
      };
    },
  };
}
