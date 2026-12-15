'use strict';
/*
 * Fetches pages and files from CONNECTED sites for the exporter running in a
 * tab. A page cannot read another site itself (the browser blocks it), but the
 * extension can, for sites the user has allowed in the settings.
 *
 * Read-only by design: GET requests only, only to sites the user granted, with
 * the user's own browser login on that site. Nothing is stored or sent elsewhere.
 */

const PASS_HEADERS = ['content-type', 'content-length', 'retry-after', 'x-seraph-loginreason'];
const MAX_BYTES = 40 * 1024 * 1024;     // message channel limit, with room for base64

function toBase64(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

async function handleFetch(msg) {
  let u;
  try { u = new URL(msg.url); } catch (_) { return { error: 'bad-url' }; }
  if (!/^https?:$/.test(u.protocol)) return { error: 'bad-url' };
  let allowed = false;
  try { allowed = await chrome.permissions.contains({ origins: [u.origin + '/*'] }); } catch (_) {}
  if (!allowed) return { error: 'no-permission' };

  const headers = {};
  for (const [k, v] of Object.entries(msg.headers || {})) {
    if (/^(accept|x-atlassian-token|x-experimentalapi)$/i.test(k)) headers[k] = String(v);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(Math.max(Number(msg.timeoutMs) || 30000, 1000), 120000));
  try {
    const res = await fetch(u.href, { method: 'GET', credentials: 'include', headers, signal: ctrl.signal, redirect: 'follow' });
    const out = { status: res.status, ok: res.ok, redirected: res.redirected, url: res.url, headers: {} };
    for (const h of PASS_HEADERS) { const v = res.headers.get(h); if (v !== null) out.headers[h] = v; }
    if (msg.binary && res.ok) {
      const len = Number(res.headers.get('content-length') || 0);
      const limit = Math.min(Number(msg.maxBytes) || MAX_BYTES, MAX_BYTES);
      if (len > limit) return { ...out, error: 'too-large', size: len };
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > limit) return { ...out, error: 'too-large', size: bytes.length };
      out.binary = true;
      out.body = toBase64(bytes);
    } else {
      out.binary = false;
      out.body = await res.text();
    }
    return out;
  } catch (e) {
    return { error: e && e.name === 'AbortError' ? 'timeout' : `network: ${(e && e.message) || e}` };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.source !== 'page-export' || msg.type !== 'pe-fetch') return false;
  if (sender.id !== chrome.runtime.id) return false;          // only our own exporter
  handleFetch(msg).then(sendResponse, e => sendResponse({ error: String((e && e.message) || e) }));
  return true;                                                // answer asynchronously
});
