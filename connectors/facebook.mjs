/**
 * connectors/facebook.mjs — Facebook Messenger (Meta Graph API v21.0) Connector
 * Production-ready:
 *  - GET hub.challenge & POST X-Hub-Signature-256 verification
 *  - Multi-entry / multi-messaging batch parsing (no dropped messages)
 *  - Bot Self-Echo vs Human Staff Echo differentiation (prevents self-mute, enables Sapo Auto-Mute 12h)
 *  - 2000-char Messenger text chunking + live Graph API outbound sender (with safe dry-run + PSID whitelist)
 *  - Customer image CDN download to base64 for Visual Search & Non-Outfit Gate
 *  - Live Page Access Token verification against Graph API /me
 */
import crypto from 'node:crypto';
import { validateFields } from './shared.mjs';

export const GRAPH_API_VERSION = 'v21.0';
export const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

export const meta = {
  id: 'facebook',
  name: 'Facebook Messenger',
  shortLabel: 'Facebook',
  badge: 'FB',
  color: '#1558B0',
  sapoParallel: true,
  difficulty: 'Trung bình (Test ngay với Tester; 3–7 ngày Meta duyệt App cho mọi khách)',
  webhookPath: '/webhook/facebook',
  rules: {
    allowExternalLinks: true,
    maxImages: 5,
    replyWindowHours: 24,
    supportsEchoAutoMute: true
  },
  fields: [
    { key: 'pageId', label: 'Page ID', type: 'text', required: true, placeholder: 'VD: 102938475612345', hint: 'ID của Fanpage trong Meta Business Suite (không dùng ID cá nhân).' },
    { key: 'pageName', label: 'Tên Fanpage hiển thị', type: 'text', required: false, placeholder: 'VD: Sand Outfit - Bán & Cho Thuê Trang Phục', hint: 'Nhãn hiển thị trên giao diện Sand OmniAI.' },
    { key: 'pageAccessToken', label: 'Page Access Token', type: 'password', required: true, placeholder: 'EAAG...', hint: 'Token dài hạn cấp quyền pages_messaging cho Fanpage.' },
    { key: 'appSecret', label: 'App Secret (Meta App)', type: 'password', required: true, placeholder: '32 ký tự hex từ Meta App Dashboard', hint: 'Dùng để xác minh chữ ký X-Hub-Signature-256 trên mỗi webhook.' },
    { key: 'verifyToken', label: 'Webhook Verify Token', type: 'text', required: true, placeholder: 'VD: sand_outfit_fb_verify_2026', hint: 'Chuỗi tự đặt khớp với ô Verify Token khi khai báo Webhook trên Meta.' },
    { key: 'appId', label: 'Meta App ID (khuyên dùng)', type: 'text', required: false, placeholder: 'VD: 123456789012345', hint: 'Giúp phân biệt chính xác tin Echo của Bot với tin Nhân viên gõ trên Sapo/Meta.' }
  ],
  setupSteps: [
    'Vào developers.facebook.com -> Tạo App loại Business -> Thêm sản phẩm Messenger.',
    'Trong Messenger -> Access Tokens: chọn Fanpage Sand Outfit để sinh Page Access Token và lưu vào .env.local (SAND_FB_PAGE_ACCESS_TOKEN).',
    'Mở Cloudflare Tunnel (cloudflared tunnel --url http://127.0.0.1:3456) hoặc dùng domain VPS HTTPS để lấy Callback URL: https://<domain>/webhook/facebook.',
    'Trong Meta Webhooks: dán Callback URL + Verify Token (khớp SAND_FB_VERIFY_TOKEN), bấm Verify and Save, rồi đăng ký 2 sự kiện: messages và message_echoes.',
    'Chạy test an toàn với SAND_FB_LIVE_SEND=true và SAND_FB_ALLOWED_PSIDS=<PSID nick test>; khi ổn định mới xóa whitelist và gửi App Review quyền pages_messaging.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

/**
 * Splits text cleanly into chunks <= maxLen (Meta Messenger hard limit is 2000 chars).
 */
export function splitMessengerText(text, maxLen = 1900) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let cut = remaining.lastIndexOf('\n\n', maxLen);
    if (cut < Math.floor(maxLen * 0.4)) cut = remaining.lastIndexOf('\n', maxLen);
    if (cut < Math.floor(maxLen * 0.4)) cut = remaining.lastIndexOf(' ', maxLen);
    if (cut <= 0) cut = maxLen;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
}

/**
 * Checks whether a PSID is permitted when SAND_FB_ALLOWED_PSIDS whitelist is configured.
 */
export function isPsidAllowed(rawUserId, allowedPsidsCsv = '') {
  const csv = String(allowedPsidsCsv || '').trim();
  if (!csv) return true;
  const cleanId = String(rawUserId || '').replace(/^fb_/, '').trim();
  if (!cleanId) return false;
  const allowSet = new Set(
    csv.split(',').map((s) => s.trim().replace(/^fb_/, '')).filter(Boolean)
  );
  return allowSet.size === 0 || allowSet.has(cleanId);
}

/**
 * Verifies either GET hub.challenge handshake or POST X-Hub-Signature-256 HMAC.
 */
export function verifyWebhook({ method = 'POST', query = {}, headers = {}, rawBody = '', config = {} }) {
  const m = String(method || 'POST').toUpperCase();
  if (m === 'GET') {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'] || '';
    const expected = String(config.verifyToken || '').trim();
    if (mode === 'subscribe' && challenge && (!expected || token === expected)) {
      return { ok: true, status: 200, challenge: String(challenge), reason: 'verified_challenge' };
    }
    return { ok: false, status: 403, reason: 'invalid_verify_token' };
  }

  const secret = String(config.appSecret || '').trim();
  const sigHeader = String(headers['x-hub-signature-256'] || '').trim();
  if (!secret) {
    return { ok: true, skippedSignature: true, reason: 'simulator_no_secret' };
  }
  if (!sigHeader.startsWith('sha256=')) {
    return { ok: false, status: 401, reason: 'missing_x_hub_signature_256' };
  }
  const expectedSig = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const valid = sigHeader.length === expectedSig.length &&
    crypto.timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expectedSig));
  return valid
    ? { ok: true, status: 200, reason: 'signature_valid' }
    : { ok: false, status: 401, reason: 'signature_mismatch' };
}

function normalizeMessagingEvent(ev = {}, pageIdHint = '', rawBody = {}, { ownAppId = '', sentMessageIds = null } = {}) {
  const hasMessage = Boolean(ev?.message);
  const hasPostback = Boolean(ev?.postback);
  const isNonMessageEvent = Boolean(!hasMessage && !hasPostback && !rawBody?.text);
  const isEcho = Boolean(ev?.message?.is_echo);
  const mid = String(ev?.message?.mid || '').trim();
  const echoAppId = ev?.message?.app_id !== undefined && ev?.message?.app_id !== null
    ? String(ev.message.app_id).trim()
    : '';
  const isOwnBotEcho = Boolean(
    isEcho && (
      (ownAppId && echoAppId && String(ownAppId).trim() === echoAppId) ||
      (mid && sentMessageIds && typeof sentMessageIds.has === 'function' && sentMessageIds.has(mid))
    )
  );

  const psid = String(isEcho ? (ev?.recipient?.id || '') : (ev?.sender?.id || ev?.threadId || '')).trim();
  const pageId = String(pageIdHint || (isEcho ? ev?.sender?.id : ev?.recipient?.id) || '').trim();
  const attachments = Array.isArray(ev?.message?.attachments) ? ev.message.attachments : [];
  const imageUrls = attachments
    .filter((a) => a?.type === 'image' && a?.payload?.url)
    .map((a) => String(a.payload.url));
  const imgAtt = imageUrls[0] || '';
  const text = String(
    ev?.message?.text ||
    ev?.postback?.title ||
    ev?.postback?.payload ||
    ev?.text ||
    ''
  ).trim();

  return {
    channel: meta.id,
    pageId,
    messageId: mid,
    echoAppId,
    isNonMessageEvent,
    ignoreAsBotSelfEcho: isOwnBotEcho,
    threadId: psid ? (psid.startsWith('fb_') ? psid : `fb_${psid}`) : '',
    rawUserId: psid,
    senderName: String(ev?.sender?.name || ev?.senderName || (psid ? `Khách FB (${psid.slice(-4)})` : 'Khách Facebook')).trim(),
    text,
    hasUserImage: Boolean(imgAtt),
    imageUrl: imgAtt,
    imageUrls,
    isSelf: isEcho && !isOwnBotEcho,
    isEcho,
    timestamp: Number(ev?.timestamp || Date.now()),
    rawEvent: rawBody
  };
}

/**
 * Parses ALL messaging events across ALL entries in a Meta Webhook POST batch.
 */
export function parseIncomingBatch(body = {}, opts = {}) {
  if (!Array.isArray(body?.entry) || body.entry.length === 0) {
    return [normalizeMessagingEvent(body, '', body, opts)];
  }
  const events = [];
  for (const entry of body.entry) {
    const pageId = String(entry?.id || '').trim();
    const list = Array.isArray(entry?.messaging) ? entry.messaging : [];
    for (const ev of list) {
      events.push(normalizeMessagingEvent(ev, pageId, body, opts));
    }
  }
  return events;
}

/**
 * Single-event convenience parser (kept for backward compatibility with simulator & unit tests).
 */
export function parseIncoming(body = {}, opts = {}) {
  const all = parseIncomingBatch(body, opts);
  return all[0] || normalizeMessagingEvent(body, '', body, opts);
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const recipientId = String(config.rawUserId || config.recipientId || 'PSID_DEMO').replace(/^fb_/, '');
  const messages = [];
  for (const chunk of splitMessengerText(replyText, 1900)) {
    messages.push({
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: { text: chunk }
    });
  }
  for (const url of (imageUrls || []).slice(0, meta.rules.maxImages)) {
    if (!url) continue;
    messages.push({
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: {
        attachment: {
          type: 'image',
          payload: { url, is_reusable: true }
        }
      }
    });
  }
  return {
    endpoint: `POST ${GRAPH_API_BASE}/me/messages`,
    channel: meta.id,
    requests: messages
  };
}

/**
 * Sends outbound Messenger messages (text chunks + product images) via Meta Graph API v21.0.
 * Defaults to dryRun=true unless explicitly enabled with a valid Page Access Token.
 */
export async function sendFacebookOutbound({
  recipientId,
  replyText = '',
  imageUrls = [],
  pageAccessToken = '',
  dryRun = true,
  sentMessageIds = null,
  showTyping = true,
  fetchImpl = globalThis.fetch
}) {
  const cleanRecipient = String(recipientId || '').replace(/^fb_/, '').trim();
  const formatted = formatOutbound(replyText, imageUrls, { recipientId: cleanRecipient });
  const token = String(pageAccessToken || '').trim();

  if (dryRun || !token || !cleanRecipient) {
    return {
      ok: true,
      dryRun: true,
      reason: dryRun ? 'dry_run_mode' : (!token ? 'missing_page_access_token' : 'missing_recipient_id'),
      sentCount: 0,
      sentMids: [],
      errors: [],
      requests: formatted.requests
    };
  }

  const endpoint = `${GRAPH_API_BASE}/me/messages?access_token=${encodeURIComponent(token)}`;
  if (showTyping && formatted.requests.length > 0) {
    try {
      await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: cleanRecipient }, sender_action: 'typing_on' }),
        signal: AbortSignal.timeout(4000)
      });
    } catch {}
  }

  const sentMids = [];
  const errors = [];
  for (const reqBody of formatted.requests) {
    try {
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(10000)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data?.error) {
        errors.push({
          status: resp.status,
          code: data?.error?.code || null,
          subcode: data?.error?.error_subcode || null,
          message: data?.error?.message || `HTTP ${resp.status}`
        });
      } else if (data?.message_id) {
        sentMids.push(String(data.message_id));
        if (sentMessageIds && typeof sentMessageIds.add === 'function') {
          sentMessageIds.add(String(data.message_id));
        }
      }
    } catch (err) {
      errors.push({ status: 0, message: err?.message || 'Network error' });
    }
  }

  return {
    ok: errors.length === 0,
    dryRun: false,
    sentCount: sentMids.length,
    sentMids,
    errors,
    requests: formatted.requests
  };
}

/**
 * Downloads a customer-sent Messenger CDN image into base64 for Visual Search & Non-Outfit Gate.
 */
export async function downloadFacebookImage(imageUrl, { fetchImpl = globalThis.fetch, maxBytes = 10 * 1024 * 1024 } = {}) {
  const url = String(imageUrl || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: 'invalid_image_url' };
  try {
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    const mimeType = String(resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!mimeType.startsWith('image/')) return { ok: false, error: `unsupported_mime:${mimeType}` };
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0 || buf.length > maxBytes) return { ok: false, error: 'image_size_out_of_range' };
    return { ok: true, base64: buf.toString('base64'), mimeType };
  } catch (err) {
    return { ok: false, error: err?.message || 'download_failed' };
  }
}

/**
 * Verifies a Page Access Token live against Meta Graph API /me.
 */
export async function verifyFacebookTokenLive({ pageAccessToken = '', pageId = '', fetchImpl = globalThis.fetch }) {
  const token = String(pageAccessToken || '').trim();
  if (!token) return { ok: false, error: 'Thiếu Page Access Token.' };
  try {
    const url = `${GRAPH_API_BASE}/me?fields=id,name&access_token=${encodeURIComponent(token)}`;
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.error) {
      return {
        ok: false,
        status: resp.status,
        error: data?.error?.message || `Graph API HTTP ${resp.status}`
      };
    }
    const returnedId = String(data.id || '').trim();
    const returnedName = String(data.name || '').trim();
    const expectedId = String(pageId || '').trim();
    const pageIdMatched = !expectedId || returnedId === expectedId;
    return {
      ok: pageIdMatched,
      pageId: returnedId,
      pageName: returnedName,
      pageIdMatched,
      message: pageIdMatched
        ? `Token hợp lệ! Đã kết nối Fanpage "${returnedName}" (ID: ${returnedId}).`
        : `Token thuộc Fanpage "${returnedName}" (ID: ${returnedId}), KHÔNG khớp Page ID đã nhập (${expectedId}).`
    };
  } catch (err) {
    return { ok: false, error: `Không kết nối được Graph API: ${err?.message || err}` };
  }
}

export function buildSimulatedWebhookPayload({
  threadId = '100088990011',
  senderName = 'Khách Facebook Demo',
  text = 'có bà ba đỏ không',
  isStaffEcho = false,
  pageId = '102938475612345',
  appId = ''
} = {}) {
  const cleanPsid = String(threadId).replace(/^fb_/, '');
  const message = {
    mid: `m_sim_${Date.now()}`,
    is_echo: Boolean(isStaffEcho),
    text
  };
  if (appId) message.app_id = appId;
  return {
    object: 'page',
    entry: [{
      id: pageId,
      time: Date.now(),
      messaging: [{
        sender: { id: isStaffEcho ? pageId : cleanPsid, name: isStaffEcho ? 'Nhân viên Fanpage' : senderName },
        recipient: { id: isStaffEcho ? cleanPsid : pageId },
        timestamp: Date.now(),
        message
      }]
    }]
  };
}
