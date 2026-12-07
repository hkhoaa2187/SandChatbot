/**
 * connectors/zalo_oa.mjs — Zalo Official Account (ZOA Premium / Gói Tăng trưởng & Toàn diện)
 */
import crypto from 'node:crypto';
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'zalo_oa',
  name: 'Zalo OA (ZOA Premium)',
  shortLabel: 'ZOA',
  badge: 'ZOA',
  color: '#0068FF',
  sapoParallel: true,
  difficulty: 'Dễ (1–3 ngày nếu đã có OA xác thực / Premium)',
  webhookPath: '/webhook/zalo-oa',
  rules: {
    allowExternalLinks: true,
    maxImages: 5,
    replyWindowHours: 48,
    ackTimeoutMs: 2000,
    tokenRefreshHours: 25,
    supportsEchoAutoMute: true
  },
  fields: [
    { key: 'oaId', label: 'OA ID', type: 'text', required: true, placeholder: 'VD: 100020003000400050', hint: 'Mã định danh Zalo OA trên trang oa.zalo.me.' },
    { key: 'oaName', label: 'Tên Zalo OA hiển thị', type: 'text', required: false, placeholder: 'VD: Trang Phục Sand Fashion OA', hint: 'Nhãn hiển thị trong Sand OmniAI.' },
    { key: 'appId', label: 'Zalo App ID', type: 'text', required: true, placeholder: 'VD: 41892301928371', hint: 'App ID tạo tại developers.zalo.me.' },
    { key: 'appSecret', label: 'App Secret Key', type: 'password', required: true, placeholder: 'Secret Key của Zalo App', hint: 'Dùng để gọi API OAuth v4 làm mới access_token mỗi 25 giờ.' },
    { key: 'oaSecretKey', label: 'OA Secret Key (Chữ ký Webhook)', type: 'password', required: true, placeholder: 'OA Secret Key', hint: 'Dùng kiểm tra header X-ZEvent-Signature khi Zalo bắn webhook về.' },
    { key: 'accessToken', label: 'OA Access Token (hạn 25h)', type: 'password', required: true, placeholder: 'Token hiện tại...', hint: 'Hệ thống hỗ trợ tự làm mới bằng Refresh Token qua mutex chống race-condition.' },
    { key: 'refreshToken', label: 'OA Refresh Token (dùng 1 lần)', type: 'password', required: true, placeholder: 'Refresh token dùng 1 lần...', hint: 'Lưu ý: mỗi lần refresh Zalo cấp refresh_token mới và hủy cái cũ.' }
  ],
  setupSteps: [
    'Đảm bảo Zalo OA đang ở gói Nâng cao / Premium (ZOA) để mở đủ API gửi tin nhắn CS & Webhook.',
    'Vào developers.zalo.me → Tạo Ứng dụng → Liên kết với Zalo OA của shop và xin quyền Official Account API v3.',
    'Trong mục Webhook của App: dán URL (<baseUrl>/webhook/zalo-oa). Server tự trả HTTP 200 OK ngay (<50ms, chuẩn <2s của Zalo) rồi xử lý ngầm.',
    'Bật 4 sự kiện: user_send_text, user_send_image (nhận tin khách) và oa_send_text, oa_send_image (nhân viên gõ trên Sapo/ZOA để kích hoạt Auto-Mute 12h).',
    'Chạy đồng thời song song với Sapo OmniAI hoàn toàn bình thường (không bị đá phiên đăng nhập).'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

/**
 * Verifies Zalo OA X-ZEvent-Signature: "mac=" + sha256(appId + rawBody + timestamp + oaSecretKey)
 */
export function verifyWebhook({ headers = {}, rawBody = '', body = {}, config = {} }) {
  const oaSecret = String(config.oaSecretKey || '').trim();
  const appId = String(config.appId || body?.app_id || '').trim();
  const sig = String(headers['x-zevent-signature'] || '').trim();
  if (!oaSecret) {
    return { ok: true, skippedSignature: true, reason: 'simulator_no_secret' };
  }
  if (!sig) {
    return { ok: false, status: 401, reason: 'missing_x_zevent_signature' };
  }
  const timestamp = String(body?.timestamp || '').trim();
  const digest = crypto.createHash('sha256').update(`${appId}${rawBody}${timestamp}${oaSecret}`, 'utf8').digest('hex');
  const expected = `mac=${digest}`;
  const eqConst = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const valid = eqConst(sig, expected) || eqConst(sig, digest);
  return valid
    ? { ok: true, status: 200, reason: 'signature_valid' }
    : { ok: false, status: 401, reason: 'signature_mismatch' };
}

let refreshInFlight = null;
/**
 * Mutex-locked OAuth v4 token refresher so single-use refresh_token never races under concurrent webhooks.
 */
export async function refreshZaloOaToken({ appId, appSecret, refreshToken, dryRun = true }) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        expiresInSec: 90000,
        note: 'Dry-run thành công: cơ chế mutex khóa đơn luồng sẵn sàng cho OAuth v4 (access_token 25h + single-use refresh_token).'
      };
    }
    const resp = await fetch('https://oauth.zaloapp.com/v4/oa/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        secret_key: String(appSecret || '')
      },
      body: new URLSearchParams({
        app_id: String(appId || ''),
        refresh_token: String(refreshToken || ''),
        grant_type: 'refresh_token'
      })
    });
    const data = await resp.json();
    if (!resp.ok || data.error) {
      throw new Error(data.error_description || data.error_name || `Zalo OAuth HTTP ${resp.status}`);
    }
    return {
      ok: true,
      dryRun: false,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresInSec: Number(data.expires_in || 90000)
    };
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export function parseIncoming(body = {}) {
  const eventName = String(body.event_name || 'user_send_text').trim();
  const isStaffEcho = eventName.startsWith('oa_send_');
  const rawUserId = String(isStaffEcho ? (body?.recipient?.id || '') : (body?.sender?.id || body?.threadId || '')).trim();
  const oaId = String(isStaffEcho ? (body?.sender?.id || '') : (body?.recipient?.id || '')).trim();
  const attachments = Array.isArray(body?.message?.attachments) ? body.message.attachments : [];
  const imgAtt = attachments.find(a => a?.type === 'image' && a?.payload?.url);
  const text = String(body?.message?.text || body?.text || '').trim();

  return {
    channel: meta.id,
    eventName,
    oaId,
    threadId: rawUserId ? (rawUserId.startsWith('zoa_') ? rawUserId : `zoa_${rawUserId}`) : '',
    rawUserId,
    senderName: String(body?.sender?.name || body?.senderName || (rawUserId ? `Khách ZOA (${rawUserId.slice(-4)})` : 'Khách Zalo OA')).trim(),
    text,
    hasUserImage: eventName.includes('image') || Boolean(imgAtt),
    imageUrl: imgAtt ? imgAtt.payload.url : '',
    isSelf: isStaffEcho,
    isEcho: isStaffEcho,
    timestamp: Number(body?.timestamp || Date.now()),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const userId = String(config.rawUserId || config.userId || 'ZALO_USER_ID').replace(/^zoa_/, '');
  const requests = [];
  if (replyText) {
    requests.push({
      recipient: { user_id: userId },
      message: { text: replyText }
    });
  }
  for (const url of (imageUrls || []).slice(0, meta.rules.maxImages)) {
    requests.push({
      recipient: { user_id: userId },
      message: {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'media',
            elements: [{ media_type: 'image', url }]
          }
        }
      }
    });
  }
  return {
    endpoint: 'POST https://openapi.zalo.me/v3.0/oa/message/cs',
    channel: meta.id,
    requests
  };
}

export function buildSimulatedWebhookPayload({ threadId = '8490123456789012', senderName = 'Khách Zalo OA Demo', text = 'shop có áo dài đỏ không', isStaffEcho = false, oaId = '100020003000400050', appId = '41892301928371' } = {}) {
  const cleanUserId = String(threadId).replace(/^zoa_/, '');
  return {
    app_id: appId,
    oa_id: oaId,
    event_name: isStaffEcho ? 'oa_send_text' : 'user_send_text',
    timestamp: String(Date.now()),
    sender: {
      id: isStaffEcho ? oaId : cleanUserId,
      name: isStaffEcho ? 'Nhân viên ZOA' : senderName
    },
    recipient: {
      id: isStaffEcho ? cleanUserId : oaId
    },
    message: {
      msg_id: `zoa_sim_${Date.now()}`,
      text
    }
  };
}
