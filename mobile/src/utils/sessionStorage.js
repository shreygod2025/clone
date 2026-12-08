// Persistent Auth & Chat Session Storage (Cookies + LocalStorage on Web, AsyncStorage on Native)
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'oll_crm_auth_session';
const CHAT_SESSION_PREFIX = 'oll_panel_chat_session_';
const DEFAULT_EXPIRY_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// In-memory fallback
let memorySession = null;

function writeCookie(name, value, days) {
  if (typeof document !== 'undefined') {
    try {
      const maxAge = days * 24 * 60 * 60;
      const encoded = encodeURIComponent(value);
      document.cookie = `${name}=${encoded}; max-age=${maxAge}; path=/; SameSite=Lax;`;
    } catch {
      // Cookie writing not supported
    }
  }
}

function readCookie(name) {
  if (typeof document !== 'undefined' && document.cookie) {
    try {
      const cookies = document.cookie.split(';');
      for (let i = 0; i < cookies.length; i++) {
        const c = cookies[i].trim();
        if (c.startsWith(`${name}=`)) {
          const raw = c.substring(name.length + 1);
          return decodeURIComponent(raw);
        }
      }
    } catch {
      // Cookie reading error
    }
  }
  return null;
}

function deleteCookie(name) {
  if (typeof document !== 'undefined') {
    try {
      document.cookie = `${name}=; max-age=0; path=/; SameSite=Lax;`;
    } catch {
      // Ignore
    }
  }
}

/**
 * Saves authenticated user and token with persistent expiration
 * (Web: localStorage + cookie; Native: AsyncStorage + memory).
 */
export async function saveAuthSession(user, token, days = DEFAULT_EXPIRY_DAYS) {
  const expiresAt = Date.now() + days * MS_PER_DAY;
  const sessionData = {
    user,
    token,
    expiresAt,
    savedAt: Date.now(),
  };

  const serialized = JSON.stringify(sessionData);

  // 1. In-memory
  memorySession = sessionData;

  // 2. Web LocalStorage + Cookie
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }
  writeCookie(STORAGE_KEY, serialized, days);

  // 3. Native & Universal AsyncStorage
  try {
    await AsyncStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore AsyncStorage write error
  }

  return sessionData;
}

function parseValidSession(sessionData) {
  if (sessionData && sessionData.user && sessionData.token) {
    if (sessionData.expiresAt && Date.now() > sessionData.expiresAt) {
      return { expired: true };
    }
    return {
      expired: false,
      session: {
        user: sessionData.user,
        token: sessionData.token,
      },
    };
  }
  return { expired: false, session: null };
}

/**
 * Synchronous check (web/memory)
 */
export function getAuthSession() {
  let sessionData = null;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) sessionData = JSON.parse(raw);
    } catch {}
  }

  if (!sessionData) {
    const rawCookie = readCookie(STORAGE_KEY);
    if (rawCookie) {
      try {
        sessionData = JSON.parse(rawCookie);
      } catch {}
    }
  }

  if (!sessionData && memorySession) {
    sessionData = memorySession;
  }

  const parsed = parseValidSession(sessionData);
  if (parsed.expired) {
    clearAuthSession();
    return null;
  }
  return parsed.session;
}

/**
 * Async check (reads AsyncStorage on Android/iOS as well as web cookies/localStorage)
 */
export async function getAuthSessionAsync() {
  const syncSession = getAuthSession();
  if (syncSession) return syncSession;

  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = parseValidSession(JSON.parse(raw));
      if (parsed.expired) {
        await clearAuthSession();
        return null;
      }
      if (parsed.session) {
        memorySession = { ...parsed.session, expiresAt: Date.now() + DEFAULT_EXPIRY_DAYS * MS_PER_DAY };
        return parsed.session;
      }
    }
  } catch {}

  return null;
}

/**
 * Clears authenticated session from cookie, AsyncStorage, localStorage, and memory
 */
export async function clearAuthSession() {
  memorySession = null;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  deleteCookie(STORAGE_KEY);

  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {}
}

/**
 * Persists the user's active MongoDB AI chat session_id across app restarts
 */
export async function saveChatSessionId(userId, sessionId) {
  if (!userId || !sessionId) return;
  const key = `${CHAT_SESSION_PREFIX}${userId}`;
  writeCookie(key, sessionId, DEFAULT_EXPIRY_DAYS);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(key, sessionId);
    } catch {}
  }
  try {
    await AsyncStorage.setItem(key, sessionId);
  } catch {}
}

export async function getChatSessionIdAsync(userId) {
  if (!userId) return null;
  const key = `${CHAT_SESSION_PREFIX}${userId}`;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const val = window.localStorage.getItem(key);
      if (val) return val;
    } catch {}
  }
  const cookieVal = readCookie(key);
  if (cookieVal) return cookieVal;
  try {
    const stored = await AsyncStorage.getItem(key);
    if (stored) return stored;
  } catch {}
  return null;
}
