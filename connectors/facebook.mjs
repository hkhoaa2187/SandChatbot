/**
 * connectors/facebook.mjs — Facebook Messenger (Meta Graph API) Connector
 */
import crypto from 'node:crypto';
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'facebook',
  name: 'Facebook Messenger',
  shortLabel: 'Facebook',
  badge: 'FB',
  color: '#1877F2',
  sapoParallel: true,
  difficulty: 'Trung bình (1–2 tuần Meta duyệt App)',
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
    { key: 'verifyToken', label: 'Webhook Verify Token', type: 'text', required: true, placeholder: 'VD: sand_outfit_fb_verify_2026', hint: 'Chuỗi tự đặt khớp với ô Verify Token khi khai báo Webhook trên Meta.' }
  ],
  setupSteps: [
    'Vào developers.facebook.com → Tạo App loại Business → Thêm sản phẩm Messenger.',
    'Trong Messenger → Access Tokens: chọn các Fanpage của Sand Outfit để sinh Page Access Token.',
    'Vào Webhooks → Dán Callback URL (<baseUrl>/webhook/facebook) và Verify Token để Meta gọi GET xác minh.',
    'Đăng ký 2 sự kiện bắt buộc: messages (tin khách) và message_echoes (nhân viên trả lời trên Meta/Sapo để bot tự Auto-Mute 12h).',
    'Gửi App Review quyền pages_messaging để phản hồi mọi khách hàng ngoài danh sách Tester.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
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

export function parseIncoming(body = {}) {
  const entry = Array.isArray(body.entry) ? body.entry[0] : null;
  const ev = entry && Array.isArray(entry.messaging) ? entry.messaging[0] : body;
  const isNonMessageEvent = Boolean(entry && ev && !ev.message && !body.text);
  const isEcho = Boolean(ev?.message?.is_echo);
  const psid = String(isEcho ? (ev?.recipient?.id || '') : (ev?.sender?.id || ev?.threadId || '')).trim();
  const pageId = String(entry?.id || (isEcho ? ev?.sender?.id : ev?.recipient?.id) || '').trim();
  const attachments = Array.isArray(ev?.message?.attachments) ? ev.message.attachments : [];
  const imgAtt = attachments.find(a => a?.type === 'image' && a?.payload?.url);
  const text = String(ev?.message?.text || ev?.text || '').trim();

  return {
    channel: meta.id,
    pageId,
    isNonMessageEvent,
    threadId: psid ? (psid.startsWith('fb_') ? psid : `fb_${psid}`) : '',
    rawUserId: psid,
    senderName: String(ev?.sender?.name || ev?.senderName || (psid ? `Khách FB (${psid.slice(-4)})` : 'Khách Facebook')).trim(),
    text,
    hasUserImage: Boolean(imgAtt),
    imageUrl: imgAtt ? imgAtt.payload.url : '',
    isSelf: isEcho,
    isEcho,
    timestamp: Number(ev?.timestamp || Date.now()),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const recipientId = String(config.rawUserId || config.recipientId || 'PSID_DEMO').replace(/^fb_/, '');
  const messages = [];
  if (replyText) {
    messages.push({
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: { text: replyText }
    });
  }
  for (const url of (imageUrls || []).slice(0, meta.rules.maxImages)) {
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
    endpoint: 'POST https://graph.facebook.com/v21.0/me/messages',
    channel: meta.id,
    requests: messages
  };
}

export function buildSimulatedWebhookPayload({ threadId = '100088990011', senderName = 'Khách Facebook Demo', text = 'có bà ba đỏ không', isStaffEcho = false, pageId = '102938475612345' } = {}) {
  const cleanPsid = String(threadId).replace(/^fb_/, '');
  return {
    object: 'page',
    entry: [{
      id: pageId,
      time: Date.now(),
      messaging: [{
        sender: { id: isStaffEcho ? pageId : cleanPsid, name: isStaffEcho ? 'Nhân viên Fanpage' : senderName },
        recipient: { id: isStaffEcho ? cleanPsid : pageId },
        timestamp: Date.now(),
        message: {
          mid: `m_sim_${Date.now()}`,
          is_echo: Boolean(isStaffEcho),
          text
        }
      }]
    }]
  };
}
