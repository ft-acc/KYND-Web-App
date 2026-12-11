import mysql from 'mysql2/promise';
import { env, envInt, isProduction } from './config';

// One pool for the whole process. `tsx watch` re-evaluates this module on every
// change, and a fresh pool each time leaks connections until MySQL hits
// max_connections, so the pool is cached on globalThis and rebuilt only when the
// configuration actually changes.
type PoolCache = { pool?: mysql.Pool; key?: string };

const globalScope = globalThis as unknown as { __helprMysql?: PoolCache };
if (!globalScope.__helprMysql) globalScope.__helprMysql = {};

function resolvePassword(): string {
  const fromEnv = process.env.MYSQL_PASSWORD;
  if (isProduction()) {
    if (!fromEnv?.trim() || /^(change[_ -]?me|changeme|password|root123)/i.test(fromEnv)) {
      throw new Error('A non-placeholder MYSQL_PASSWORD is required in production.');
    }
    return fromEnv;
  }
  if (fromEnv) return fromEnv;
  // Dev-only fallback so local `npm run dev` still works without a .env.
  console.warn('[mysql] MYSQL_PASSWORD unset; using insecure local default. Do not use in production.');
  return 'root123';
}

function requiredInProduction(name: string, localDefault: string): string {
  const value = env(name);
  if (!isProduction()) return value || localDefault;
  if (!value) throw new Error(`${name} environment variable is required in production.`);
  return value;
}

function buildConfig(): mysql.PoolOptions {
  const user = requiredInProduction('MYSQL_USER', 'root');
  if (isProduction() && user.toLowerCase() === 'root') {
    throw new Error('MYSQL_USER must be a non-root account in production.');
  }
  return {
    host: requiredInProduction('MYSQL_HOST', 'localhost'),
    port: envInt('MYSQL_PORT', 3306, 1, 65535),
    user,
    password: resolvePassword(),
    database: requiredInProduction('MYSQL_DATABASE', 'urban_service'),
    waitForConnections: true,
    // Per process. Running N API replicas (PM2 cluster, compose scale) means N×
    // this against MySQL's max_connections (151 by default), so raise it here
    // rather than multiplying replicas blindly.
    connectionLimit: envInt('MYSQL_CONNECTION_LIMIT', 10, 1, 100),
    queueLimit: 0,
    // Every stored DATETIME is Singapore wall-clock. Returning them as strings
    // stops mysql2 from reinterpreting them in the process timezone, and pinning
    // each connection to +08:00 makes NOW()/CURRENT_TIMESTAMP agree.
    dateStrings: true,
  };
}

export function getPool(): mysql.Pool {
  const cache = globalScope.__helprMysql as PoolCache;
  const config = buildConfig();
  const key = JSON.stringify(config);
  if (cache.pool && cache.key === key) return cache.pool;

  if (cache.pool) {
    try {
      void cache.pool.end().catch(() => undefined);
    } catch {
      /* already closed */
    }
  }

  const pool = mysql.createPool(config);
  pool.on('connection', (connection) => {
    connection.query('SET time_zone = "+08:00"');
  });
  cache.pool = pool;
  cache.key = key;
  return pool;
}

// Lazy facade: the pool (and its configuration checks) materialises on first
// use, which keeps module import free of side effects for tests and lets
// bootstrap.ts load .env first. Own properties win, so `pool.query = stub` in
// tests (and any future instrumentation) still works.
const poolTarget = {} as mysql.Pool;
const pool: mysql.Pool = new Proxy(poolTarget, {
  get(target, property) {
    if (Object.prototype.hasOwnProperty.call(target, property)) {
      return (target as unknown as Record<string | symbol, unknown>)[property];
    }
    const real = getPool() as unknown as Record<string | symbol, unknown>;
    const value = real[property];
    return typeof value === 'function' ? value.bind(getPool()) : value;
  },
});

export default pool;

export type Queryable = Pick<mysql.Pool, 'query'>;

/** Rows of a SELECT. */
export async function query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const [rows] = await getPool().query(sql, params);
  return rows as T[];
}

/** First row of a SELECT, or null. */
export async function one<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

/** INSERT/UPDATE/DELETE; returns affected rows and the insert id. */
export async function exec(sql: string, params: any[] = []): Promise<mysql.ResultSetHeader> {
  const [result] = await getPool().query(sql, params);
  return result as mysql.ResultSetHeader;
}

/** Run `work` inside a transaction on a single connection. */
export async function tx<T>(work: (connection: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      /* connection already gone */
    }
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Serialise `work` across processes with a MySQL named lock (GET_LOCK). The lock
 * lives on its own connection, so it is released even if `work` throws.
 */
export async function withLock<T>(
  name: string,
  timeoutSeconds: number,
  work: () => Promise<T>
): Promise<T> {
  const connection = await getPool().getConnection();
  try {
    const [rows] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [name, timeoutSeconds]);
    if (Number((rows as any[])?.[0]?.acquired) !== 1) {
      throw new Error(`Could not acquire lock ${name} within ${timeoutSeconds}s.`);
    }
    return await work();
  } finally {
    try {
      await connection.query('SELECT RELEASE_LOCK(?)', [name]);
    } catch {
      /* connection already gone */
    }
    connection.release();
  }
}
