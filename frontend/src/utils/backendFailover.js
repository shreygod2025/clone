/**
 * Automatic Backend Health-Check & Failover Manager
 *
 * Checks `${REACT_APP_BACKEND_URL}/health` first on startup (with fallback check
 * to `/api/health` if `/health` returns 404). If the primary backend is not
 * responding (network error, timeout, or 5xx outage), transparently switches all
 * outgoing API traffic (`fetchClient` and native `fetch`) to `REACT_APP_BACKUP_URL`
 * (e.g. Render backup deployment).
 *
 * Also performs runtime failover if the primary backend drops mid-session and
 * periodically checks `/health` in the background to recover when primary returns.
 */

const normalizeBaseUrl = (url) => (url || '').trim().replace(/\/+$/, '');
const DEFAULT_PROD_BACKEND = 'https://api.oll.co';

export const PRIMARY_BACKEND_URL = normalizeBaseUrl(
  process.env.REACT_APP_BACKEND_URL ||
    (process.env.NODE_ENV === 'production' ? DEFAULT_PROD_BACKEND : '')
);
export const BACKUP_BACKEND_URL = normalizeBaseUrl(
  process.env.REACT_APP_BACKUP_URL ||
    process.env.REACT_BACKUP_URL ||
    process.env.REACT_BACKEND_URL ||
    ''
);

const HEALTH_TIMEOUT_MS = 4000;
const RECOVERY_CHECK_INTERVAL_MS = 60000;

const FAILOVER_HTTP_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

let usingBackup = false;
let initialCheckPromise = null;
let runtimeHealthCheckPromise = null;
let recoveryTimer = null;
let nativeFetchRef = null;
let fetchWrapped = false;

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Deduplicated runtime `/health` verification used before failing over on a
 * single request timeout or transient network error, so a slow endpoint or
 * brief client Wi-Fi/4G drop never causes AWS ↔ Render flapping.
 */
export function verifyPrimaryBeforeFailover(timeoutMs = HEALTH_TIMEOUT_MS) {
  if (!hasDistinctBackup() || isBrowserOffline()) {
    return Promise.resolve(true); // treat primary as "don't switch" when offline or no backup
  }
  if (!runtimeHealthCheckPromise) {
    runtimeHealthCheckPromise = checkPrimaryHealth(timeoutMs).finally(() => {
      runtimeHealthCheckPromise = null;
    });
  }
  return runtimeHealthCheckPromise;
}

export function isVercelAppHost() {
  if (typeof window === 'undefined' || !window.location?.hostname) return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'vercel.app' || host.endsWith('.vercel.app');
}

const hasDistinctBackup = () =>
  Boolean(PRIMARY_BACKEND_URL && BACKUP_BACKEND_URL && PRIMARY_BACKEND_URL !== BACKUP_BACKEND_URL);

const isPrerenderEnv = () =>
  typeof navigator !== 'undefined' && /ReactSnap/i.test(navigator.userAgent || '');

function getNativeFetch() {
  if (nativeFetchRef) return nativeFetchRef;
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
    return window.fetch.bind(window);
  }
  if (typeof fetch === 'function') {
    return fetch;
  }
  return null;
}

export function isFailoverStatus(status) {
  return FAILOVER_HTTP_STATUSES.has(status);
}

export function isUsingBackupBackend() {
  return usingBackup && hasDistinctBackup();
}

export function getActiveBackendUrl() {
  return isUsingBackupBackend() ? BACKUP_BACKEND_URL : PRIMARY_BACKEND_URL;
}

export function isPrimaryBackendUrl(url) {
  if (!url || !PRIMARY_BACKEND_URL) return false;
  const str = String(url);
  return str === PRIMARY_BACKEND_URL || str.startsWith(`${PRIMARY_BACKEND_URL}/`) || str.startsWith(`${PRIMARY_BACKEND_URL}?`);
}

export function shouldUseVercelSameOriginProxy() {
  return isVercelAppHost() && !isPrerenderEnv() && !isUsingBackupBackend();
}

export function rewriteToBackupUrl(url) {
  if (!hasDistinctBackup() || !isPrimaryBackendUrl(url)) return String(url || '');
  return BACKUP_BACKEND_URL + String(url).slice(PRIMARY_BACKEND_URL.length);
}

export function rewriteBackendUrl(url) {
  if (!url) return url;
  if (isUsingBackupBackend() && isPrimaryBackendUrl(url)) {
    return rewriteToBackupUrl(url);
  }
  if (shouldUseVercelSameOriginProxy() && isPrimaryBackendUrl(url)) {
    const relativePath = String(url).slice(PRIMARY_BACKEND_URL.length);
    if (
      relativePath === '/api' ||
      relativePath.startsWith('/api/') ||
      relativePath.startsWith('/api?')
    ) {
      return relativePath;
    }
  }
  return url;
}

async function probeUrl(url, timeoutMs = HEALTH_TIMEOUT_MS) {
  const rawFetch = getNativeFetch();
  if (!rawFetch) return { ok: true, status: 200 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await rawFetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return { ok: res.status === 200, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe `${PRIMARY_BACKEND_URL}/health` first and require HTTP 200.
 * Falls back to `/api/health` only if `/health` returns 404 (older backend builds).
 */
export async function checkPrimaryHealth(timeoutMs = HEALTH_TIMEOUT_MS) {
  if (!PRIMARY_BACKEND_URL) return true;

  if (isVercelAppHost() && !isPrerenderEnv()) {
    const proxyRes = await probeUrl('/api/health', timeoutMs);
    return proxyRes.status === 200;
  }

  const rootRes = await probeUrl(`${PRIMARY_BACKEND_URL}/health`, timeoutMs);
  if (rootRes.status === 200) return true;

  if (rootRes.status === 404) {
    const apiRes = await probeUrl(`${PRIMARY_BACKEND_URL}/api/health`, timeoutMs);
    if (apiRes.status === 200) return true;
  }

  return false;
}

function schedulePrimaryRecoveryCheck() {
  if (recoveryTimer || typeof window === 'undefined' || !hasDistinctBackup()) return;
  recoveryTimer = window.setInterval(async () => {
    if (!usingBackup) {
      window.clearInterval(recoveryTimer);
      recoveryTimer = null;
      return;
    }
    const healthy = await checkPrimaryHealth(HEALTH_TIMEOUT_MS);
    if (healthy) {
      usingBackup = false;
      console.info(`[BackendFailover] Primary backend (${PRIMARY_BACKEND_URL}) recovered. Switching back from backup.`);
      window.clearInterval(recoveryTimer);
      recoveryTimer = null;
    }
  }, RECOVERY_CHECK_INTERVAL_MS);
}

export function switchToBackupBackend(reason = 'health check failed') {
  if (!hasDistinctBackup()) return false;
  if (!usingBackup) {
    usingBackup = true;
    console.warn(
      `[BackendFailover] Primary backend (${PRIMARY_BACKEND_URL}) unavailable (${reason}). Switching to backup (${BACKUP_BACKEND_URL}).`
    );
    schedulePrimaryRecoveryCheck();
  }
  return true;
}

/**
 * Run (or await) the initial `/health` check on the primary backend.
 * Resolves to the active backend URL (`PRIMARY_BACKEND_URL` or `BACKUP_BACKEND_URL`).
 */
export function ensureBackendReady() {
  if (!hasDistinctBackup() || isPrerenderEnv()) {
    return Promise.resolve(PRIMARY_BACKEND_URL);
  }
  if (usingBackup) {
    return Promise.resolve(BACKUP_BACKEND_URL);
  }
  // If browser reports offline, don't cache a failed startup check or flip to backup
  if (isBrowserOffline()) {
    return Promise.resolve(PRIMARY_BACKEND_URL);
  }
  if (!initialCheckPromise) {
    initialCheckPromise = checkPrimaryHealth(HEALTH_TIMEOUT_MS)
      .then((healthy) => {
        if (!healthy) {
          switchToBackupBackend('/health did not respond');
          return BACKUP_BACKEND_URL;
        }
        return PRIMARY_BACKEND_URL;
      })
      .catch(() => {
        switchToBackupBackend('/health error');
        return BACKUP_BACKEND_URL;
      });
  }
  return initialCheckPromise;
}

function extractRequestUrl(input) {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return '';
}

function rebuildRequestWithUrl(input, newUrl) {
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return new Request(newUrl, input);
  }
  return newUrl;
}

/**
 * Install a transparent `window.fetch` wrapper so both `fetchClient` and direct
 * `fetch()` calls wait for the initial `/health` check and automatically route
 * to `REACT_APP_BACKUP_URL` when the primary backend is unreachable.
 */
export function installFetchFailover() {
  if (fetchWrapped || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  if ((!hasDistinctBackup() && !isVercelAppHost()) || isPrerenderEnv()) {
    return;
  }

  nativeFetchRef = window.fetch.bind(window);
  fetchWrapped = true;

  // Kick off the startup /health probe immediately
  ensureBackendReady();

  window.fetch = async function failoverFetch(input, init) {
    const rawUrl = extractRequestUrl(input);

    // Only intercept requests targeting the primary backend URL
    if (!isPrimaryBackendUrl(rawUrl)) {
      return nativeFetchRef(input, init);
    }

    // Wait for the initial /health check before sending the first primary request
    await ensureBackendReady();

    if (isUsingBackupBackend()) {
      const backupUrl = rewriteToBackupUrl(rawUrl);
      return nativeFetchRef(rebuildRequestWithUrl(input, backupUrl), init);
    }

    const targetUrl = rewriteBackendUrl(rawUrl);
    const primaryInput = targetUrl !== rawUrl ? rebuildRequestWithUrl(input, targetUrl) : input;

    try {
      const response = await nativeFetchRef(primaryInput, init);
      if (isFailoverStatus(response.status) && hasDistinctBackup()) {
        // Verify /health before failing over on 503 so an upstream 3rd-party error doesn't switch backends unnecessarily
        const primaryStillHealthy = response.status === 503
          ? await verifyPrimaryBeforeFailover(HEALTH_TIMEOUT_MS)
          : false;
        if (!primaryStillHealthy) {
          switchToBackupBackend(`HTTP ${response.status}`);
          const backupUrl = rewriteToBackupUrl(rawUrl);
          return nativeFetchRef(rebuildRequestWithUrl(input, backupUrl), init);
        }
      }
      return response;
    } catch (err) {
      // Do not retry or fail over if the caller aborted or the browser itself is offline
      if ((err && err.name === 'AbortError') || isBrowserOffline()) {
        throw err;
      }
      if (hasDistinctBackup()) {
        const primaryStillHealthy = await verifyPrimaryBeforeFailover(HEALTH_TIMEOUT_MS);
        if (!primaryStillHealthy) {
          const backupUrl = rewriteToBackupUrl(rawUrl);
          // Only commit failover if the backup actually responds; if backup also
          // fails with a network/DNS error (e.g. client 4G/Wi-Fi drop), keep
          // primary active so we don't flap when the user's connection returns.
          const backupResponse = await nativeFetchRef(rebuildRequestWithUrl(input, backupUrl), init);
          switchToBackupBackend(err?.message || 'network error');
          return backupResponse;
        }
      }
      throw err;
    }
  };
}

export default {
  PRIMARY_BACKEND_URL,
  BACKUP_BACKEND_URL,
  checkPrimaryHealth,
  ensureBackendReady,
  getActiveBackendUrl,
  isUsingBackupBackend,
  isPrimaryBackendUrl,
  isFailoverStatus,
  rewriteBackendUrl,
  rewriteToBackupUrl,
  switchToBackupBackend,
  verifyPrimaryBeforeFailover,
  installFetchFailover,
};
