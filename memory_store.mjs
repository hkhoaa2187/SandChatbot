import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, 'sandoutfit_memory.db');

let db = null;
const pendingSbWrites = new Map();

function enqueueSbWrite(threadId, taskFn) {
  const key = String(threadId || '__global__').trim();
  const prev = pendingSbWrites.get(key) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() => taskFn())
    .catch((err) => {
      if (err?.message) {
        console.error(`[Supabase Sync Error] (${key}):`, err.message);
      }
    });
  pendingSbWrites.set(key, next);
  next.finally(() => {
    if (pendingSbWrites.get(key) === next) pendingSbWrites.delete(key);
  });
  return next;
}

export async function waitForPendingSupabaseWrites(threadId, timeoutMs = 2500) {
  const key = String(threadId || '__global__').trim();
  const p = pendingSbWrites.get(key);
  if (!p) return;
  await Promise.race([
    p.catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

const sbStats = {
  syncedWrites: 0,
  failedWrites: 0,
  lastError: '',
  lastErrorAt: null,
  lastSuccessAt: null
};

export function compactProduct(p) {
  if (!p || typeof p !== 'object') return null;
  return {
    id: p.id || '',
    sku: p.sku || '',
    n: p.n || '',
    sn: p.sn || '',
    p: p.p ?? null,
    p_max: p.p_max ?? null,
    buy: p.buy ?? null,
    gp: p.gp || '',
    m: p.m || '',
    c: p.c || '',
    full_url: p.full_url || '',
    full_img: p.full_img || '',
    imgs: Array.isArray(p.imgs) ? p.imgs.slice(0, 2) : [],
    avail: p.avail !== false
  };
}

export function parseIntakeHints(rawText = '') {
  const norm = String(rawText || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const dateM = norm.match(/(?:(?:ngay|mung)\s*)?\d{1,2}\s*[\/\-]\s*\d{1,2}(?:\s*[\/\-]\s*\d{2,4})?|ngay\s*\d+|mung\s*\d+|thu\s*[2-7]|chu\s*nhat|cuoi\s*tuan|hom\s*nay|ngay\s*mai|ngay\s*mot/i);
  const qtyM = norm.match(/(\d+\s*(?:bo|cai|chiec|set|cap|do|nguoi))/i);
  const sizeM = norm.match(/(?:size\s*[a-z0-9]+|\b1m\d{1,2}\b|\b\d{2,3}\s*kg\b)/i);
  return {
    intakeDate: dateM ? dateM[0].trim() : '',
    intakeQty: qtyM ? qtyM[1].trim() : '',
    intakeSize: sizeM ? sizeM[0].trim() : ''
  };
}

function getDb() {
  if (db) return db;
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS conversations (
      thread_id TEXT PRIMARY KEY,
      sender_name TEXT DEFAULT '',
      active_sku TEXT DEFAULT '',
      active_product TEXT DEFAULT NULL,
      last_results TEXT DEFAULT '[]',
      page_offset INTEGER DEFAULT 0,
      query_context TEXT DEFAULT '{}',
      pending_handoff TEXT DEFAULT NULL,
      muted_info TEXT DEFAULT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      image_urls TEXT DEFAULT '[]',
      meta TEXT DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_thread_ts ON messages(thread_id, id DESC);
    CREATE TABLE IF NOT EXISTS handoffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      active_sku TEXT DEFAULT '',
      sample_summary TEXT DEFAULT '',
      customer_request TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      intake_date TEXT DEFAULT '',
      intake_qty TEXT DEFAULT '',
      intake_size TEXT DEFAULT '',
      staff_note TEXT DEFAULT '',
      resolved_by TEXT DEFAULT '',
      updated_at INTEGER DEFAULT NULL,
      resolved_at INTEGER DEFAULT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // Safe SQLite migration for pre-existing DB files
  const alterCols = [
    "ALTER TABLE handoffs ADD COLUMN intake_date TEXT DEFAULT ''",
    "ALTER TABLE handoffs ADD COLUMN intake_qty TEXT DEFAULT ''",
    "ALTER TABLE handoffs ADD COLUMN intake_size TEXT DEFAULT ''",
    "ALTER TABLE handoffs ADD COLUMN staff_note TEXT DEFAULT ''",
    "ALTER TABLE handoffs ADD COLUMN resolved_by TEXT DEFAULT ''",
    "ALTER TABLE handoffs ADD COLUMN updated_at INTEGER DEFAULT NULL",
    "ALTER TABLE handoffs ADD COLUMN resolved_at INTEGER DEFAULT NULL"
  ];
  for (const sql of alterCols) {
    try { db.exec(sql); } catch {}
  }
  return db;
}

function cleanSupabaseCreds(cfg = {}) {
  const url = String(cfg.supabaseUrl || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(cfg.supabaseKey || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  return url && key ? { url, key } : null;
}

function decodeJwtRole(token = '') {
  const tok = String(token || '').trim();
  if (tok.startsWith('sb_secret_')) return 'service_role';
  if (tok.startsWith('sb_publishable_')) return 'anon';
  try {
    const parts = tok.split('.');
    if (parts.length !== 3) return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(pad, 'base64').toString('utf8'));
    return String(payload.role || '').trim();
  } catch {
    return '';
  }
}

function buildSupabaseHeaders(key, extraHeaders = {}) {
  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extraHeaders
  };
  if (String(key || '').split('.').length === 3) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function sbRequest(creds, method, tablePath, body = null, extraHeaders = {}, { trackStats = false } = {}) {
  const headers = buildSupabaseHeaders(creds.key, extraHeaders);
  try {
    const resp = await fetch(`${creds.url}/rest/v1/${tablePath}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000)
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      const err = new Error(`Supabase HTTP ${resp.status}: ${txt.slice(0, 140)}`);
      err.status = resp.status;
      throw err;
    }
    if (trackStats) {
      sbStats.syncedWrites += 1;
      sbStats.lastSuccessAt = new Date().toISOString();
    }
    const text = await resp.text();
    return text ? JSON.parse(text) : null;
  } catch (err) {
    if (trackStats) {
      sbStats.failedWrites += 1;
      sbStats.lastError = err.message;
      sbStats.lastErrorAt = new Date().toISOString();
    }
    throw err;
  }
}

export function appendMessage(threadId, role, content, { imageUrls = [], meta = {}, supabase } = {}) {
  if (!threadId || !content) return;
  const now = Date.now();
  try {
    getDb()
      .prepare('INSERT INTO messages (thread_id, role, content, image_urls, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(threadId, role, String(content), JSON.stringify(imageUrls || []), JSON.stringify(meta || {}), now);
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    enqueueSbWrite(threadId, () => sbRequest(creds, 'POST', 'sand_messages', {
      thread_id: threadId,
      role,
      content: String(content),
      image_urls: imageUrls || [],
      meta: meta || {}
    }, {}, { trackStats: true }));
  }
}

export function appendMessageTurn(threadId, userText, modelText, { userImages = [], modelImages = [], meta = {}, supabase } = {}) {
  if (!threadId) return;
  const rowsToPost = [];
  const baseTs = Date.now();
  try {
    const stmt = getDb().prepare('INSERT INTO messages (thread_id, role, content, image_urls, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    if (userText) {
      stmt.run(threadId, 'user', String(userText), JSON.stringify(userImages || []), '{}', baseTs);
      rowsToPost.push({ thread_id: threadId, role: 'user', content: String(userText), image_urls: userImages || [], meta: {} });
    }
    if (modelText) {
      stmt.run(threadId, 'model', String(modelText), JSON.stringify(modelImages || []), JSON.stringify(meta || {}), baseTs + 1);
      rowsToPost.push({ thread_id: threadId, role: 'model', content: String(modelText), image_urls: modelImages || [], meta: meta || {} });
    }
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds && rowsToPost.length > 0) {
    enqueueSbWrite(threadId, () => sbRequest(creds, 'POST', 'sand_messages', rowsToPost, {}, { trackStats: true }));
  }
}

export async function getRecentMessages(threadId, limit = 12, { supabase } = {}) {
  if (!threadId) return [];
  let localMsgs = [];
  try {
    const rows = getDb()
      .prepare("SELECT role, content, created_at FROM messages WHERE thread_id = ? AND role IN ('user', 'model') ORDER BY id DESC LIMIT ?")
      .all(threadId, limit);
    localMsgs = repairChronologicalTurns(
      rows.reverse().map((r) => ({
        role: r.role === 'model' ? 'model' : 'user',
        text: r.content,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null
      }))
    ).map((r) => ({ role: r.role, text: r.text }));
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    // Wait for any in-flight Supabase write for this thread so turn N is never missed on turn N+1
    await waitForPendingSupabaseWrites(threadId, 2500);
    try {
      const rows = await sbRequest(
        creds,
        'GET',
        `sand_messages?thread_id=eq.${encodeURIComponent(threadId)}&role=in.(user,model)&order=id.desc&limit=${limit}`
      );
      if (Array.isArray(rows) && rows.length > 0) {
        const remoteMsgs = repairChronologicalTurns(
          rows.reverse().map((r) => ({
            role: r.role === 'model' ? 'model' : 'user',
            text: r.content,
            createdAt: r.created_at || null
          }))
        ).map((r) => ({ role: r.role, text: r.text }));
        // If local SQLite has more recent messages (e.g. a Supabase write failed temporarily), keep the fuller history
        if (localMsgs.length > remoteMsgs.length && localMsgs[localMsgs.length - 1]?.text !== remoteMsgs[remoteMsgs.length - 1]?.text) {
          return localMsgs;
        }
        return remoteMsgs;
      }
    } catch {}
  }

  return localMsgs;
}

export function upsertConversationState(threadId, data = {}, { supabase } = {}) {
  if (!threadId) return;
  const now = Date.now();
  const parseSafe = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
  let mergedObj = null;

  try {
    const existing = getDb()
      .prepare('SELECT * FROM conversations WHERE thread_id = ?')
      .get(threadId);
    const existingActive = parseSafe(existing?.active_product, null);
    const existingResults = parseSafe(existing?.last_results, []);
    const existingContext = parseSafe(existing?.query_context, {});
    const existingPending = parseSafe(existing?.pending_handoff, null);
    const existingMuted = parseSafe(existing?.muted_info, null);

    const activeProd = data.activeProduct !== undefined
      ? compactProduct(data.activeProduct)
      : existingActive;
    const lastResults = data.lastResults !== undefined
      ? (Array.isArray(data.lastResults) ? data.lastResults.slice(0, 24).map(compactProduct).filter(Boolean) : [])
      : existingResults;

    mergedObj = {
      senderName: data.senderName ?? existing?.sender_name ?? '',
      activeSku: data.activeSku ?? activeProd?.sku ?? existing?.active_sku ?? '',
      activeProduct: activeProd,
      lastResults,
      pageOffset: data.pageOffset !== undefined ? Number(data.pageOffset) : (existing?.page_offset ?? 0),
      queryContext: data.queryContext !== undefined ? (data.queryContext || {}) : existingContext,
      pendingHandoff: data.pendingHandoff !== undefined ? data.pendingHandoff : existingPending,
      mutedInfo: data.mutedInfo !== undefined ? data.mutedInfo : existingMuted
    };

    getDb().prepare(`
      INSERT INTO conversations (thread_id, sender_name, active_sku, active_product, last_results, page_offset, query_context, pending_handoff, muted_info, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(thread_id) DO UPDATE SET
        sender_name = excluded.sender_name,
        active_sku = excluded.active_sku,
        active_product = excluded.active_product,
        last_results = excluded.last_results,
        page_offset = excluded.page_offset,
        query_context = excluded.query_context,
        pending_handoff = excluded.pending_handoff,
        muted_info = excluded.muted_info,
        updated_at = excluded.updated_at
    `).run(
      threadId,
      mergedObj.senderName,
      mergedObj.activeSku,
      JSON.stringify(mergedObj.activeProduct),
      JSON.stringify(mergedObj.lastResults),
      mergedObj.pageOffset,
      JSON.stringify(mergedObj.queryContext),
      JSON.stringify(mergedObj.pendingHandoff),
      JSON.stringify(mergedObj.mutedInfo),
      now
    );
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    const payload = mergedObj || {
      senderName: data.senderName || '',
      activeSku: data.activeSku || '',
      activeProduct: compactProduct(data.activeProduct),
      lastResults: Array.isArray(data.lastResults) ? data.lastResults.slice(0, 24).map(compactProduct).filter(Boolean) : [],
      pageOffset: data.pageOffset || 0,
      queryContext: data.queryContext || {},
      pendingHandoff: data.pendingHandoff || null,
      mutedInfo: data.mutedInfo || null
    };
    enqueueSbWrite(threadId, () => sbRequest(creds, 'POST', 'sand_conversations?on_conflict=thread_id', {
      thread_id: threadId,
      sender_name: payload.senderName,
      active_sku: payload.activeSku,
      active_product: payload.activeProduct,
      last_results: payload.lastResults,
      page_offset: payload.pageOffset,
      query_context: payload.queryContext,
      pending_handoff: payload.pendingHandoff,
      muted_info: payload.mutedInfo,
      updated_at: new Date(now).toISOString()
    }, { Prefer: 'resolution=merge-duplicates' }, { trackStats: true }));
  }
}

export function getConversationState(threadId) {
  if (!threadId) return null;
  try {
    const row = getDb().prepare('SELECT * FROM conversations WHERE thread_id = ?').get(threadId);
    if (!row) return null;
    const parse = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
    return {
      threadId: row.thread_id,
      senderName: row.sender_name,
      activeSku: row.active_sku,
      activeProduct: parse(row.active_product, null),
      lastResults: parse(row.last_results, []),
      pageOffset: row.page_offset || 0,
      queryContext: parse(row.query_context, {}),
      pendingHandoff: parse(row.pending_handoff, null),
      mutedInfo: parse(row.muted_info, null),
      updatedAt: row.updated_at || 0
    };
  } catch {
    return null;
  }
}

export async function getConversationStateAsync(threadId, { supabase } = {}) {
  const localState = getConversationState(threadId);
  const creds = cleanSupabaseCreds(supabase);
  if (!creds || !threadId) return localState;

  await waitForPendingSupabaseWrites(threadId, 2500);
  try {
    const rows = await sbRequest(
      creds,
      'GET',
      `sand_conversations?thread_id=eq.${encodeURIComponent(threadId)}&limit=1`
    );
    const remote = Array.isArray(rows) ? rows[0] : null;
    if (!remote) return localState;

    const remoteTs = remote.updated_at ? new Date(remote.updated_at).getTime() : 0;
    const localTs = Number(localState?.updatedAt || 0);
    // Prefer localState ONLY if it is strictly newer AND already populated
    if (localState && localTs > remoteTs && (localState.activeProduct || (localState.lastResults && localState.lastResults.length > 0))) {
      return localState;
    }

    const hydrated = {
      threadId: remote.thread_id,
      senderName: remote.sender_name || localState?.senderName || '',
      activeSku: remote.active_sku || '',
      activeProduct: remote.active_product || null,
      lastResults: Array.isArray(remote.last_results) ? remote.last_results : [],
      pageOffset: Number(remote.page_offset || 0),
      queryContext: remote.query_context || {},
      pendingHandoff: remote.pending_handoff || null,
      mutedInfo: remote.muted_info || null,
      updatedAt: remoteTs || Date.now()
    };
    // Warm local SQLite cache without echoing back to Supabase
    upsertConversationState(threadId, hydrated, { supabase: { supabaseUrl: '', supabaseKey: '' } });
    return hydrated;
  } catch {
    return localState;
  }
}

export function recordHandoff(threadId, { senderName = '', activeSku = '', sampleSummary = '', customerRequest = '', supabase } = {}) {
  if (!threadId) return null;
  const now = Date.now();
  const hints = parseIntakeHints(customerRequest);
  let insertedId = null;
  try {
    const res = getDb()
      .prepare('INSERT INTO handoffs (thread_id, sender_name, active_sku, sample_summary, customer_request, status, intake_date, intake_qty, intake_size, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(threadId, senderName, activeSku, sampleSummary, customerRequest, 'open', hints.intakeDate, hints.intakeQty, hints.intakeSize, now, now);
    insertedId = Number(res.lastInsertRowid || 0) || null;
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    const baseBody = {
      thread_id: threadId,
      sender_name: senderName,
      active_sku: activeSku,
      sample_summary: sampleSummary,
      customer_request: customerRequest,
      status: 'open'
    };
    const fullBody = {
      ...baseBody,
      intake_date: hints.intakeDate,
      intake_qty: hints.intakeQty,
      intake_size: hints.intakeSize
    };
    sbRequest(creds, 'POST', 'sand_handoffs', fullBody, {}, { trackStats: true }).catch((err) => {
      if (err?.status === 400) {
        return sbRequest(creds, 'POST', 'sand_handoffs', baseBody, {}, { trackStats: true }).catch(() => {});
      }
    });
  }
  return insertedId;
}

export function listHandoffs(limit = 20) {
  try {
    return getDb()
      .prepare('SELECT id, thread_id AS threadId, sender_name AS senderName, active_sku AS activeSku, sample_summary AS sampleSummary, customer_request AS text, status, intake_date AS intakeDate, intake_qty AS intakeQty, intake_size AS intakeSize, staff_note AS staffNote, resolved_by AS resolvedBy, updated_at AS updatedAt, resolved_at AS resolvedAt, created_at AS ts FROM handoffs ORDER BY id DESC LIMIT ?')
      .all(limit);
  } catch {
    return [];
  }
}

export async function listHandoffsAsync(limit = 30, { supabase } = {}) {
  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    try {
      const rows = await sbRequest(creds, 'GET', `sand_handoffs?order=created_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        return rows.map((r) => ({
          id: r.id,
          threadId: r.thread_id,
          senderName: r.sender_name || '',
          activeSku: r.active_sku || '',
          sampleSummary: r.sample_summary || '',
          text: r.customer_request || '',
          status: r.status || 'open',
          intakeDate: r.intake_date || '',
          intakeQty: r.intake_qty || '',
          intakeSize: r.intake_size || '',
          staffNote: r.staff_note || '',
          resolvedBy: r.resolved_by || '',
          updatedAt: r.updated_at || r.created_at,
          resolvedAt: r.resolved_at || null,
          ts: r.created_at,
          source: 'supabase'
        }));
      }
    } catch {}
  }
  return listHandoffs(limit).map((r) => ({ ...r, source: 'sqlite' }));
}

export async function updateHandoffStatus(id, { status = 'in_progress', staffNote, resolvedBy, supabase } = {}) {
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) {
    return { ok: false, error: 'ID handoff không hợp lệ' };
  }
  const allowedStatus = new Set(['open', 'in_progress', 'done']);
  const nextStatus = allowedStatus.has(status) ? status : 'in_progress';
  const now = Date.now();
  const resolvedAt = nextStatus === 'done' ? now : null;

  let localUpdated = false;
  try {
    const existing = getDb().prepare('SELECT * FROM handoffs WHERE id = ?').get(numId);
    if (existing) {
      getDb().prepare(`
        UPDATE handoffs
        SET status = ?,
            staff_note = COALESCE(?, staff_note),
            resolved_by = COALESCE(?, resolved_by),
            updated_at = ?,
            resolved_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        staffNote !== undefined ? String(staffNote) : null,
        resolvedBy !== undefined ? String(resolvedBy) : null,
        now,
        resolvedAt,
        numId
      );
      localUpdated = true;
    }
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  let remoteUpdated = false;
  if (creds) {
    const patchBody = {
      status: nextStatus,
      updated_at: new Date(now).toISOString(),
      resolved_at: nextStatus === 'done' ? new Date(now).toISOString() : null
    };
    if (staffNote !== undefined) patchBody.staff_note = String(staffNote);
    if (resolvedBy !== undefined) patchBody.resolved_by = String(resolvedBy);
    try {
      await sbRequest(creds, 'PATCH', `sand_handoffs?id=eq.${numId}`, patchBody, { Prefer: 'return=representation' }, { trackStats: true });
      remoteUpdated = true;
    } catch (err) {
      if (err?.status === 400) {
        try {
          await sbRequest(creds, 'PATCH', `sand_handoffs?id=eq.${numId}`, { status: nextStatus }, { Prefer: 'return=representation' }, { trackStats: true });
          remoteUpdated = true;
        } catch (err2) {
          if (!localUpdated) return { ok: false, error: err2.message };
        }
      } else if (!localUpdated) {
        return { ok: false, error: err.message };
      }
    }
  }

  return { ok: localUpdated || remoteUpdated, id: numId, status: nextStatus, localUpdated, remoteUpdated };
}

export async function listConversationsAsync(limit = 30, { supabase } = {}) {
  const inferCh = (tid) => {
    const s = String(tid || '');
    if (s.startsWith('fb_')) return 'facebook';
    if (s.startsWith('zoa_')) return 'zalo_oa';
    if (s.startsWith('zlp_')) return 'zalo_personal';
    if (s.startsWith('tt_')) return 'tiktok';
    if (s.startsWith('shp_')) return 'shopee';
    if (s.startsWith('web_')) return 'website';
    return 'zalo_oa';
  };
  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    try {
      const rows = await sbRequest(creds, 'GET', `sand_conversations?order=updated_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        return rows.map((r) => {
          const qc = r.query_context && typeof r.query_context === 'object' ? r.query_context : {};
          return {
            threadId: r.thread_id,
            senderName: r.sender_name || r.thread_id,
            channel: qc.channel || inferCh(r.thread_id),
            pageLabel: qc.pageLabel || '',
            activeSku: r.active_sku || '',
            activeProduct: r.active_product || null,
            muted: Boolean(r.muted_info),
            updatedAt: r.updated_at || null,
            source: 'supabase'
          };
        });
      }
    } catch {}
  }

  try {
    const parseSafe = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
    const rows = getDb()
      .prepare('SELECT thread_id, sender_name, active_sku, active_product, query_context, muted_info, updated_at FROM conversations ORDER BY updated_at DESC LIMIT ?')
      .all(limit);
    return rows.map((r) => {
      const qc = parseSafe(r.query_context, {});
      return {
        threadId: r.thread_id,
        senderName: r.sender_name || r.thread_id,
        channel: qc?.channel || inferCh(r.thread_id),
        pageLabel: qc?.pageLabel || '',
        activeSku: r.active_sku || '',
        activeProduct: parseSafe(r.active_product, null),
        muted: Boolean(parseSafe(r.muted_info, null)),
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        source: 'sqlite'
      };
    });
  } catch {
    return [];
  }
}

export function repairChronologicalTurns(items) {
  const out = Array.isArray(items) ? [...items] : [];
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i];
    const b = out[i + 1];
    if (a?.role === 'model' && b?.role === 'user' && (i === 0 || out[i - 1]?.role !== 'user')) {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : NaN;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : NaN;
      if (Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(tb - ta) <= 300) {
        out[i] = b;
        out[i + 1] = a;
        i += 1;
      }
    }
  }
  return out;
}

export async function listMessagesAsync(threadId, limit = 60, { supabase } = {}) {
  if (!threadId) return [];
  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    try {
      const rows = await sbRequest(
        creds,
        'GET',
        `sand_messages?thread_id=eq.${encodeURIComponent(threadId)}&order=id.desc&limit=${limit}`
      );
      if (Array.isArray(rows)) {
        const mapped = rows.reverse().map((r) => ({
          id: r.id,
          role: r.role,
          text: r.content || '',
          images: Array.isArray(r.image_urls) ? r.image_urls : [],
          meta: r.meta || {},
          createdAt: r.created_at || null
        }));
        return repairChronologicalTurns(mapped);
      }
    } catch {}
  }

  try {
    const parseSafe = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
    const rows = getDb()
      .prepare('SELECT id, role, content, image_urls, meta, created_at FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
      .all(threadId, limit);
    const mapped = rows.reverse().map((r) => ({
      id: r.id,
      role: r.role,
      text: r.content || '',
      images: parseSafe(r.image_urls, []),
      meta: parseSafe(r.meta, {}),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : null
    }));
    return repairChronologicalTurns(mapped);
  } catch {
    return [];
  }
}

export function clearMemory(threadId = '', { includeRemote = false, supabase } = {}) {
  try {
    const database = getDb();
    if (!threadId) {
      database.exec('DELETE FROM messages; DELETE FROM conversations; DELETE FROM handoffs;');
    } else {
      database.prepare('DELETE FROM messages WHERE thread_id = ?').run(threadId);
      database.prepare('DELETE FROM conversations WHERE thread_id = ?').run(threadId);
      database.prepare('DELETE FROM handoffs WHERE thread_id = ?').run(threadId);
    }
  } catch {}

  if (!includeRemote) return;
  const creds = cleanSupabaseCreds(supabase);
  if (creds && threadId) {
    const enc = encodeURIComponent(threadId);
    sbRequest(creds, 'DELETE', `sand_messages?thread_id=eq.${enc}`).catch(() => {});
    sbRequest(creds, 'DELETE', `sand_conversations?thread_id=eq.${enc}`).catch(() => {});
    sbRequest(creds, 'DELETE', `sand_handoffs?thread_id=eq.${enc}`).catch(() => {});
  }
}

export async function deleteConversationAsync(threadId, { includeRemote = false, supabase } = {}) {
  const tid = String(threadId || '').trim();
  if (!tid) {
    return { ok: false, error: 'Thiếu threadId', deletedLocal: false, deletedRemote: false };
  }

  let deletedLocal = false;
  try {
    const database = getDb();
    database.prepare('DELETE FROM messages WHERE thread_id = ?').run(tid);
    database.prepare('DELETE FROM conversations WHERE thread_id = ?').run(tid);
    database.prepare('DELETE FROM handoffs WHERE thread_id = ?').run(tid);
    deletedLocal = true;
  } catch {}

  if (!includeRemote) {
    return { ok: true, threadId: tid, deletedLocal, deletedRemote: false };
  }

  const creds = cleanSupabaseCreds(supabase);
  if (!creds) {
    return { ok: true, threadId: tid, deletedLocal, deletedRemote: false };
  }

  const enc = encodeURIComponent(tid);
  try {
    await Promise.all([
      sbRequest(creds, 'DELETE', `sand_messages?thread_id=eq.${enc}`, null, {}, { trackStats: true }),
      sbRequest(creds, 'DELETE', `sand_handoffs?thread_id=eq.${enc}`, null, {}, { trackStats: true }),
      sbRequest(creds, 'DELETE', `sand_conversations?thread_id=eq.${enc}`, null, {}, { trackStats: true })
    ]);
    return { ok: true, threadId: tid, deletedLocal, deletedRemote: true };
  } catch (err) {
    return { ok: false, threadId: tid, deletedLocal, deletedRemote: false, error: err.message };
  }
}

export function getMemoryStatus(supabase = {}) {
  const creds = cleanSupabaseCreds(supabase);
  let msgCount = 0;
  let convCount = 0;
  let handoffCount = 0;
  try {
    msgCount = getDb().prepare('SELECT COUNT(*) AS c FROM messages').get().c || 0;
    convCount = getDb().prepare('SELECT COUNT(*) AS c FROM conversations').get().c || 0;
    handoffCount = getDb().prepare('SELECT COUNT(*) AS c FROM handoffs').get().c || 0;
  } catch {}
  return {
    backend: creds ? 'Supabase + SQLite Cache' : 'SQLite Local (sandoutfit_memory.db)',
    supabaseConfigured: Boolean(creds),
    dbFile: path.basename(DB_PATH),
    storedConversations: convCount,
    storedMessages: msgCount,
    storedHandoffs: handoffCount,
    supabaseSync: { ...sbStats }
  };
}

export async function testSupabaseConnection(supabase = {}) {
  const creds = cleanSupabaseCreds(supabase);
  if (!creds) return { ok: false, error: 'Chưa nhập SUPABASE_URL hoặc SUPABASE_KEY' };

  const keyRole = decodeJwtRole(creds.key);
  try {
    await Promise.all([
      sbRequest(creds, 'GET', 'sand_conversations?select=thread_id&limit=1'),
      sbRequest(creds, 'GET', 'sand_messages?select=id&limit=1'),
      sbRequest(creds, 'GET', 'sand_handoffs?select=id&limit=1')
    ]);

    let schemaUpgraded = true;
    try {
      await sbRequest(creds, 'GET', 'sand_handoffs?select=id,staff_note,intake_date&limit=1');
    } catch {
      schemaUpgraded = false;
    }

    const warnings = [];
    if (keyRole === 'anon') {
      warnings.push('Đang dùng anon key — RLS đang bật trên Supabase sẽ chặn ghi nếu chưa đổi sang service_role key.');
    }
    if (!schemaUpgraded) {
      warnings.push('Bảng sand_handoffs chưa có cột nâng cấp mới — hãy chạy lại supabase_schema.sql trong SQL Editor.');
    }

    return {
      ok: true,
      keyRole: keyRole || 'unknown',
      schemaUpgraded,
      warnings,
      message: warnings.length
        ? `Kết nối Supabase OK (cả 3 bảng). Lưu ý: ${warnings.join(' ')}`
        : 'Kết nối Supabase hoàn hảo! Đủ cả 3 bảng, cột chốt đơn mới & quyền service_role.'
    };
  } catch (err) {
    return { ok: false, keyRole: keyRole || 'unknown', error: err.message };
  }
}
