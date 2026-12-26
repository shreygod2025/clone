/**
 * Native Fetch-based HTTP Client
 *
 * Zero-dependency replacement for axios built entirely on the standard Fetch API.
 * Supports baseURL, query params, timeouts (AbortController), FormData, blob/text/json
 * responses, request/response interceptors, custom cache adapters, and abort cancellation.
 */

import {
  isPrimaryBackendUrl,
  isUsingBackupBackend,
  rewriteBackendUrl,
  rewriteToBackupUrl,
  switchToBackupBackend,
  verifyPrimaryBeforeFailover,
} from './backendFailover';

function createInterceptorManager() {
  const handlers = [];
  return {
    handlers,
    use(fulfilled, rejected) {
      handlers.push({ fulfilled, rejected });
      return handlers.length - 1;
    },
    eject(id) {
      if (handlers[id]) {
        handlers[id] = null;
      }
    },
  };
}

const DEFAULT_PROD_BACKEND = 'https://api.oll.co';

// Render edge/Cloudflare throttles large parallel bursts (>4-5 simultaneous requests) with HTTP 429
// without CORS headers. Serializing Render traffic through a small 3-slot queue + jittered backoff
// for idempotent GET/HEAD requests prevents mount-time 429/CORS errors on Vercel/backup sessions.
const BACKUP_MAX_CONCURRENT = 3;
let backupActiveCount = 0;
const backupWaitQueue = [];

function isBackupTargetUrl(url) {
  return Boolean(
    isUsingBackupBackend() ||
      (typeof url === 'string' && url.includes('.onrender.com'))
  );
}

function acquireBackupSlot() {
  if (backupActiveCount < BACKUP_MAX_CONCURRENT) {
    backupActiveCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    backupWaitQueue.push(() => {
      backupActiveCount += 1;
      resolve();
    });
  });
}

function releaseBackupSlot() {
  backupActiveCount = Math.max(0, backupActiveCount - 1);
  if (backupWaitQueue.length > 0 && backupActiveCount < BACKUP_MAX_CONCURRENT) {
    const next = backupWaitQueue.shift();
    if (next) next();
  }
}

async function runWithBackupThrottle(url, fn) {
  if (!isBackupTargetUrl(url)) {
    return fn();
  }
  await acquireBackupSlot();
  try {
    return await fn();
  } finally {
    releaseBackupSlot();
  }
}

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getDefaultBackendOrigin() {
  const configured = (process.env.REACT_APP_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') return DEFAULT_PROD_BACKEND;
  return '';
}

function buildUrl(baseURL, url, params) {
  let fullUrl = url || '';
  if (fullUrl.startsWith('undefined/api')) {
    fullUrl = fullUrl.replace(/^undefined/, '');
  }
  if (baseURL && !/^https?:\/\//i.test(fullUrl)) {
    const cleanBase = baseURL.replace(/\/+$/, '');
    const cleanPath = fullUrl.startsWith('/') ? fullUrl : `/${fullUrl}`;
    fullUrl = `${cleanBase}${cleanPath}`;
  } else if (!baseURL && !/^https?:\/\//i.test(fullUrl) && fullUrl.startsWith('/api')) {
    const origin = getDefaultBackendOrigin();
    if (origin) {
      fullUrl = `${origin}${fullUrl}`;
    }
  }

  if (params) {
    const searchParams =
      params instanceof URLSearchParams ? new URLSearchParams(params) : new URLSearchParams();

    if (!(params instanceof URLSearchParams) && typeof params === 'object') {
      Object.entries(params).forEach(([key, value]) => {
        if (value === undefined || value === null) return;
        if (Array.isArray(value)) {
          value.forEach((v) => {
            if (v !== undefined && v !== null) searchParams.append(key, String(v));
          });
        } else {
          searchParams.append(key, String(value));
        }
      });
    }

    const qs = searchParams.toString();
    if (qs) {
      fullUrl += (fullUrl.includes('?') ? '&' : '?') + qs;
    }
  }

  return rewriteBackendUrl(fullUrl);
}

function normalizeHeaders(headersObj = {}) {
  const result = {};
  Object.entries(headersObj).forEach(([key, val]) => {
    if (val !== undefined && val !== null) {
      result[key] = val;
    }
  });
  return result;
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function removeHeader(headers, name) {
  const lower = name.toLowerCase();
  Object.keys(headers).forEach((k) => {
    if (k.toLowerCase() === lower) {
      delete headers[k];
    }
  });
}

function parseResponseHeaders(headers) {
  const obj = {};
  if (headers && typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      obj[key.toLowerCase()] = value;
    });
  }
  return obj;
}

async function parseResponseBody(response, responseType) {
  if (response.status === 204 || response.status === 205) {
    return null;
  }

  if (responseType === 'blob') {
    return response.blob();
  }
  if (responseType === 'arraybuffer') {
    return response.arrayBuffer();
  }
  if (responseType === 'text') {
    return response.text();
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isCurrentSessionReadOnly() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const raw = window.localStorage.getItem('oll_user');
    if (!raw) return false;
    const u = JSON.parse(raw);
    return Boolean(u && (u.read_only === true || u.is_read_only === true));
  } catch {
    return false;
  }
}

export function isCancel(err) {
  return Boolean(
    err &&
      (err.name === 'AbortError' ||
        err.name === 'CanceledError' ||
        err.code === 'ERR_CANCELED')
  );
}

export function createFetchClient(defaultConfig = {}) {
  const instance = {
    defaults: {
      baseURL: defaultConfig.baseURL || '',
      timeout: defaultConfig.timeout || 0,
      headers: normalizeHeaders(defaultConfig.headers || {}),
    },
    interceptors: {
      request: createInterceptorManager(),
      response: createInterceptorManager(),
    },
    isCancel,
    create: (cfg = {}) => createFetchClient(cfg),
  };

  async function request(config = {}) {
    let mergedConfig = {
      ...config,
      method: (config.method || 'get').toLowerCase(),
      baseURL: config.baseURL !== undefined ? config.baseURL : instance.defaults.baseURL,
      timeout: config.timeout !== undefined ? config.timeout : instance.defaults.timeout,
      headers: {
        ...normalizeHeaders(instance.defaults.headers),
        ...normalizeHeaders(config.headers),
      },
    };

    // Run request interceptors
    for (const handler of instance.interceptors.request.handlers) {
      if (!handler) continue;
      try {
        if (handler.fulfilled) {
          mergedConfig = await handler.fulfilled(mergedConfig);
        }
      } catch (err) {
        if (handler.rejected) {
          mergedConfig = await handler.rejected(err);
        } else {
          throw err;
        }
      }
    }

    const executeFetch = async (cfg) => {
      // Allow cache or custom adapter to short-circuit network fetch
      if (typeof cfg.adapter === 'function') {
        return cfg.adapter(cfg);
      }

      const rawFullUrl = buildUrl(cfg.baseURL, cfg.url, cfg.params);
      const fullUrl = rewriteBackendUrl(rawFullUrl);
      const effectiveCfg = fullUrl !== rawFullUrl ? { ...cfg, url: fullUrl } : cfg;
      const method = (cfg.method || 'get').toUpperCase();
      if (
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
        !/\/(?:api\/)?(?:auth\/login|team-users\/login|auth\/logout)(?:$|\?)/i.test(fullUrl) &&
        isCurrentSessionReadOnly()
      ) {
        const roDetail = 'Read-only account: write access is disabled.';
        const roErr = new Error(roDetail);
        roErr.response = {
          data: { detail: roDetail },
          status: 403,
          statusText: 'Forbidden',
          headers: {},
          config: effectiveCfg,
        };
        roErr.config = effectiveCfg;
        roErr.status = 403;
        roErr.isFetchError = true;
        throw roErr;
      }
      const headers = { ...cfg.headers };

      let body;
      if (cfg.data !== undefined && method !== 'GET' && method !== 'HEAD') {
        if (
          cfg.data instanceof FormData ||
          cfg.data instanceof Blob ||
          cfg.data instanceof ArrayBuffer ||
          cfg.data instanceof URLSearchParams ||
          typeof cfg.data === 'string'
        ) {
          body = cfg.data;
          if (cfg.data instanceof FormData) {
            // Let the browser automatically set the multipart boundary
            removeHeader(headers, 'Content-Type');
          }
        } else {
          body = JSON.stringify(cfg.data);
          if (!hasHeader(headers, 'Content-Type')) {
            headers['Content-Type'] = 'application/json';
          }
        }
      } else {
        // Avoid unnecessary Content-Type on bodyless GET/HEAD requests
        if (method === 'GET' || method === 'HEAD') {
          removeHeader(headers, 'Content-Type');
        }
      }

      const controller = new AbortController();
      let timeoutId = null;
      let timedOut = false;

      // Forward external AbortSignal if provided
      const externalSignal = cfg.signal;
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      if (cfg.timeout && cfg.timeout > 0) {
        timeoutId = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, cfg.timeout);
      }

      try {
        const isIdempotent = method === 'GET' || method === 'HEAD';
        const maxRateLimitRetries = isIdempotent && !cfg._isRetry ? 2 : 0;
        let fetchResponse;

        for (let attempt = 0; attempt <= maxRateLimitRetries; attempt += 1) {
          try {
            fetchResponse = await runWithBackupThrottle(fullUrl, () =>
              fetch(fullUrl, {
                method,
                headers,
                body,
                signal: controller.signal,
                credentials: cfg.withCredentials ? 'include' : cfg.credentials || 'same-origin',
              })
            );
          } catch (networkErr) {
            const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
            const abortedByCaller = Boolean(
              timedOut ||
                externalSignal?.aborted ||
                (networkErr && networkErr.name === 'AbortError')
            );
            // Render/Cloudflare 429 responses omit CORS headers, causing fetch() to reject with TypeError.
            const canRetryBackupNetwork =
              !abortedByCaller &&
              isOnline &&
              isBackupTargetUrl(fullUrl) &&
              attempt < maxRateLimitRetries;
            if (canRetryBackupNetwork) {
              const backoffMs = (attempt + 1) * 700 + Math.floor(Math.random() * 250);
              await waitMs(backoffMs);
              continue;
            }
            throw networkErr;
          }

          if (fetchResponse.status === 429 && attempt < maxRateLimitRetries) {
            const retryAfterSec = parseFloat(fetchResponse.headers?.get?.('retry-after') || '');
            const backoffMs =
              !Number.isNaN(retryAfterSec) && retryAfterSec > 0
                ? Math.min(retryAfterSec * 1000, 5000)
                : (attempt + 1) * 700 + Math.floor(Math.random() * 250);
            await waitMs(backoffMs);
            continue;
          }
          break;
        }

        const responseHeaders = parseResponseHeaders(fetchResponse.headers);
        const data = await parseResponseBody(fetchResponse, cfg.responseType);

        const responseObj = {
          data,
          status: fetchResponse.status,
          statusText: fetchResponse.statusText,
          headers: responseHeaders,
          config: cfg,
          request: {},
        };

        if (!fetchResponse.ok) {
          const errorMsg =
            (data && typeof data === 'object' && (data.detail || data.message)) ||
            `Request failed with status code ${fetchResponse.status}`;
          const error = new Error(
            typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg)
          );
          error.response = responseObj;
          error.config = effectiveCfg;
          error.status = fetchResponse.status;
          error.isFetchError = true;
          throw error;
        }

        return responseObj;
      } catch (err) {
        if (err && err.response) {
          throw err;
        }
        if (timedOut) {
          // Only fail over to backup on a request timeout if primary `/health` is
          // actually unreachable (prevents flapping on a single slow query or 4G/Wi-Fi blip).
          // Also skip failover for FormData file uploads.
          const isUploadBody = typeof FormData !== 'undefined' && cfg.data instanceof FormData;
          if (!isUploadBody && !cfg._retriedWithBackup && isPrimaryBackendUrl(fullUrl) && !isUsingBackupBackend()) {
            const primaryStillHealthy = await verifyPrimaryBeforeFailover();
            if (!primaryStillHealthy) {
              const backupUrl = rewriteToBackupUrl(fullUrl);
              if (backupUrl && backupUrl !== fullUrl) {
                try {
                  const backupResp = await executeFetch({
                    ...cfg,
                    baseURL: '',
                    url: backupUrl,
                    params: undefined,
                    _retriedWithBackup: true,
                  });
                  switchToBackupBackend(`timeout after ${cfg.timeout}ms`);
                  return backupResp;
                } catch (backupErr) {
                  // Backup returned an actual HTTP response (e.g. 401/400) -> backup IS reachable
                  if (backupErr && backupErr.response) {
                    switchToBackupBackend(`timeout after ${cfg.timeout}ms`);
                    throw backupErr;
                  }
                  // Backup also failed with a network/timeout error -> likely client internet drop;
                  // do not switch global state to Render, let the timeout error propagate.
                }
              }
            }
          }
          const timeoutErr = new Error(`timeout of ${cfg.timeout}ms exceeded`);
          timeoutErr.code = 'ECONNABORTED';
          timeoutErr.config = cfg;
          timeoutErr.request = {};
          throw timeoutErr;
        }
        if (err && err.name === 'AbortError') {
          const cancelErr = new Error('canceled');
          cancelErr.name = 'CanceledError';
          cancelErr.code = 'ERR_CANCELED';
          cancelErr.config = cfg;
          cancelErr.request = {};
          throw cancelErr;
        }
        err.config = cfg;
        err.request = {};
        throw err;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      }
    };

    let response;
    let error;
    try {
      response = await executeFetch(mergedConfig);
    } catch (err) {
      error = err;
    }

    // Run response interceptors
    for (const handler of instance.interceptors.response.handlers) {
      if (!handler) continue;
      if (error) {
        if (handler.rejected) {
          try {
            response = await handler.rejected(error);
            error = null;
          } catch (newErr) {
            error = newErr;
          }
        }
      } else if (handler.fulfilled) {
        try {
          response = await handler.fulfilled(response);
        } catch (newErr) {
          error = newErr;
        }
      }
    }

    if (error) {
      throw error;
    }
    return response;
  }

  instance.request = request;
  instance.get = (url, config = {}) => request({ ...config, url, method: 'get' });
  instance.delete = (url, config = {}) => request({ ...config, url, method: 'delete' });
  instance.head = (url, config = {}) => request({ ...config, url, method: 'head' });
  instance.options = (url, config = {}) => request({ ...config, url, method: 'options' });
  instance.post = (url, data, config = {}) => request({ ...config, url, data, method: 'post' });
  instance.put = (url, data, config = {}) => request({ ...config, url, data, method: 'put' });
  instance.patch = (url, data, config = {}) => request({ ...config, url, data, method: 'patch' });

  return instance;
}

const fetchClient = createFetchClient();

export default fetchClient;
