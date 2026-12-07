import type Database from 'better-sqlite3';

export interface UrlPerformanceRow {
  readonly code: string;
  readonly url: string;
  readonly createdAt: string;
  readonly totalClicks: number;
  readonly periodClicks: number;
}

export interface DashboardRepository {
  /** Totales de por vida (usa el contador `click_count`, sin recorrer `clicks`). */
  totals(userId: number): { urls: number; clicks: number; urlsWithoutClicks: number };
  /** Clicks del periodo actual (>= currentStart) y del anterior ([previousStart, currentStart)). */
  periodClicks(userId: number, previousStart: string, currentStart: string): { current: number; previous: number };
  /** Clicks por día UTC desde `currentStart`; solo devuelve los días con clicks. */
  dailyClicks(userId: number, currentStart: string): { day: string; clicks: number }[];
  /** Una página de URLs del usuario (más recientes primero) con sus clicks. */
  urlPerformance(userId: number, currentStart: string, limit: number, offset: number): UrlPerformanceRow[];
}

/** Solo lectura. Requiere las tablas `urls` y `clicks`, creadas por el módulo de URLs. */
export function createDashboardRepository(db: Database.Database): DashboardRepository {
  const totalsStmt = db.prepare(`
    SELECT COUNT(*)                          AS urls,
           COALESCE(SUM(click_count), 0)     AS clicks,
           COALESCE(SUM(click_count = 0), 0) AS urlsWithoutClicks
    FROM urls WHERE user_id = ?`);

  const periodStmt = db.prepare(`
    SELECT COALESCE(SUM(c.clicked_at >= @current), 0) AS current,
           COALESCE(SUM(c.clicked_at <  @current), 0) AS previous
    FROM clicks c JOIN urls u ON u.code = c.code
    WHERE u.user_id = @userId AND c.clicked_at >= @previous`);

  const dailyStmt = db.prepare(`
    SELECT substr(c.clicked_at, 1, 10) AS day, COUNT(*) AS clicks
    FROM clicks c JOIN urls u ON u.code = c.code
    WHERE u.user_id = ? AND c.clicked_at >= ?
    GROUP BY day ORDER BY day`);

  // Se pagina primero (usa idx_urls_user_created) y solo se agrega sobre la página.
  const perfStmt = db.prepare(`
    SELECT p.code, p.url, p.created_at AS createdAt, p.click_count AS totalClicks,
           (SELECT COUNT(*) FROM clicks c WHERE c.code = p.code AND c.clicked_at >= @current) AS periodClicks
    FROM (SELECT rowid AS rid, code, url, created_at, click_count
          FROM urls WHERE user_id = @userId
          ORDER BY created_at DESC, rowid DESC LIMIT @limit OFFSET @offset) p
    ORDER BY p.created_at DESC, p.rid DESC`);

  return {
    totals: (userId) => totalsStmt.get(userId) as ReturnType<DashboardRepository['totals']>,
    periodClicks: (userId, previous, current) =>
      periodStmt.get({ userId, previous, current }) as ReturnType<DashboardRepository['periodClicks']>,
    dailyClicks: (userId, currentStart) => dailyStmt.all(userId, currentStart) as { day: string; clicks: number }[],
    urlPerformance: (userId, current, limit, offset) =>
      perfStmt.all({ userId, current, limit, offset }) as UrlPerformanceRow[],
  };
}
