const DEFAULT_JITSI_BASE_URL = 'https://meet.ffmuc.net';

export const JITSI_BASE_URL = (
  (typeof process !== 'undefined' && process.env?.REACT_APP_JITSI_BASE_URL) ||
  DEFAULT_JITSI_BASE_URL
)
  .trim()
  .replace(/\/+$/, '');

export function normalizeMeetingLink(url) {
  if (!url || typeof url !== 'string') return url || '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^https?:\/\/meet\.jit\.si(?=\/|$)/i, JITSI_BASE_URL);
}

export function buildJitsiRoomLink(roomName, config = null) {
  const cleanRoom = String(roomName || 'OLLDemo').replace(/^\/+/, '');
  const baseUrl = cleanRoom ? `${JITSI_BASE_URL}/${cleanRoom}` : JITSI_BASE_URL;
  if (!config || typeof config !== 'object') {
    return baseUrl;
  }
  const configString = Object.entries(config)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return configString ? `${baseUrl}#${configString}` : baseUrl;
}
