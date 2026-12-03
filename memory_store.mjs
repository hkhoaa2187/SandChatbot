import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, 'sandoutfit_memory.db');

let db = null;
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
      created_at INTEGER NOT NULL
    );
  `);
  return db;
}

function cleanSupabaseCreds(cfg = {}) {
  const url = String(cfg.supabaseUrl || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(cfg.supabaseKey || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  return url && key ? { url, key } : null;
}

async function sbRequest(creds, method, tablePath, body = null, extraHeaders = {}) {
  const headers = {
    apikey: creds.key,
    Authorization: `Bearer ${creds.key}`,
    'Content-Type': 'application/json',
    ...extraHeaders
  };
  const resp = await fetch(`${creds.url}/rest/v1/${tablePath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(3500)
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Supabase HTTP ${resp.status}: ${txt.slice(0, 120)}`);
  }
  const text = await resp.text();
  return text ? JSON.parse(text) : null;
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
    sbRequest(creds, 'POST', 'sand_messages', {
      thread_id: threadId,
      role,
      content: String(content),
      image_urls: imageUrls || [],
      meta: meta || {}
    }).catch(() => {});
  }
}

export async function getRecentMessages(threadId, limit = 12, { supabase } = {}) {
  if (!threadId) return [];
  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    try {
      const rows = await sbRequest(
        creds,
        'GET',
        `sand_messages?thread_id=eq.${encodeURIComponent(threadId)}&order=created_at.desc&limit=${limit}`
      );
      if (Array.isArray(rows) && rows.length > 0) {
        return rows.reverse().map((r) => ({ role: r.role === 'model' ? 'model' : 'user', text: r.content }));
      }
    } catch {}
  }

  try {
    const rows = getDb()
      .prepare('SELECT role, content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?')
      .all(threadId, limit);
    return rows.reverse().map((r) => ({ role: r.role === 'model' ? 'model' : 'user', text: r.content }));
  } catch {
    return [];
  }
}

export function upsertConversationState(threadId, data = {}, { supabase } = {}) {
  if (!threadId) return;
  const now = Date.now();
  try {
    const existing = getDb()
      .prepare('SELECT * FROM conversations WHERE thread_id = ?')
      .get(threadId);
    const merged = {
      sender_name: data.senderName ?? existing?.sender_name ?? '',
      active_sku: data.activeSku ?? existing?.active_sku ?? '',
      active_product: data.activeProduct !== undefined ? JSON.stringify(data.activeProduct) : (existing?.active_product ?? null),
      last_results: data.lastResults !== undefined ? JSON.stringify(data.lastResults) : (existing?.last_results ?? '[]'),
      page_offset: data.pageOffset !== undefined ? Number(data.pageOffset) : (existing?.page_offset ?? 0),
      query_context: data.queryContext !== undefined ? JSON.stringify(data.queryContext) : (existing?.query_context ?? '{}'),
      pending_handoff: data.pendingHandoff !== undefined ? JSON.stringify(data.pendingHandoff) : (existing?.pending_handoff ?? null),
      muted_info: data.mutedInfo !== undefined ? JSON.stringify(data.mutedInfo) : (existing?.muted_info ?? null)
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
      merged.sender_name,
      merged.active_sku,
      merged.active_product,
      merged.last_results,
      merged.page_offset,
      merged.query_context,
      merged.pending_handoff,
      merged.muted_info,
      now
    );
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    sbRequest(creds, 'POST', 'sand_conversations?on_conflict=thread_id', {
      thread_id: threadId,
      sender_name: data.senderName || '',
      active_sku: data.activeSku || '',
      active_product: data.activeProduct || null,
      last_results: data.lastResults || [],
      page_offset: data.pageOffset || 0,
      query_context: data.queryContext || {},
      pending_handoff: data.pendingHandoff || null,
      muted_info: data.mutedInfo || null,
      updated_at: new Date(now).toISOString()
    }, { Prefer: 'resolution=merge-duplicates' }).catch(() => {});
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
      mutedInfo: parse(row.muted_info, null)
    };
  } catch {
    return null;
  }
}

export function recordHandoff(threadId, { senderName = '', activeSku = '', sampleSummary = '', customerRequest = '', supabase } = {}) {
  if (!threadId) return;
  const now = Date.now();
  try {
    getDb()
      .prepare('INSERT INTO handoffs (thread_id, sender_name, active_sku, sample_summary, customer_request, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(threadId, senderName, activeSku, sampleSummary, customerRequest, 'open', now);
  } catch {}

  const creds = cleanSupabaseCreds(supabase);
  if (creds) {
    sbRequest(creds, 'POST', 'sand_handoffs', {
      thread_id: threadId,
      sender_name: senderName,
      active_sku: activeSku,
      sample_summary: sampleSummary,
      customer_request: customerRequest,
      status: 'open'
    }).catch(() => {});
  }
}

export function listHandoffs(limit = 20) {
  try {
    return getDb()
      .prepare('SELECT id, thread_id AS threadId, sender_name AS senderName, active_sku AS activeSku, sample_summary AS sampleSummary, customer_request AS text, status, created_at AS ts FROM handoffs ORDER BY id DESC LIMIT ?')
      .all(limit);
  } catch {
    return [];
  }
}

export function clearMemory(threadId = '') {
  try {
    const database = getDb();
    if (!threadId) {
      database.exec('DELETE FROM messages; DELETE FROM conversations; DELETE FROM handoffs;');
      return;
    }
    database.prepare('DELETE FROM messages WHERE thread_id = ?').run(threadId);
    database.prepare('DELETE FROM conversations WHERE thread_id = ?').run(threadId);
    database.prepare('DELETE FROM handoffs WHERE thread_id = ?').run(threadId);
  } catch {}
}

export function getMemoryStatus(supabase = {}) {
  const creds = cleanSupabaseCreds(supabase);
  let msgCount = 0;
  let convCount = 0;
  try {
    msgCount = getDb().prepare('SELECT COUNT(*) AS c FROM messages').get().c || 0;
    convCount = getDb().prepare('SELECT COUNT(*) AS c FROM conversations').get().c || 0;
  } catch {}
  return {
    backend: creds ? 'Supabase + SQLite Cache' : 'SQLite Local (sandoutfit_memory.db)',
    supabaseConfigured: Boolean(creds),
    dbFile: path.basename(DB_PATH),
    storedConversations: convCount,
    storedMessages: msgCount
  };
}

export async function testSupabaseConnection(supabase = {}) {
  const creds = cleanSupabaseCreds(supabase);
  if (!creds) return { ok: false, error: 'Chưa nhập SUPABASE_URL hoặc SUPABASE_KEY' };
  try {
    await sbRequest(creds, 'GET', 'sand_conversations?select=thread_id&limit=1');
    return { ok: true, message: 'Kết nối Supabase thành công! Sẵn sàng đồng bộ sand_conversations, sand_messages, sand_handoffs.' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
