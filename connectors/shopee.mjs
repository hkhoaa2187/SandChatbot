/**
 * connectors/shopee.mjs — Shopee Open Platform (Seller Chat API) Connector
 * Enforces allowExternalLinks: false so bot replies NEVER leak sandoutfit.com URLs onto Shopee chat.
 */
import crypto from 'node:crypto';
import { stripExternalLinksForPlatform } from '../core_engine.mjs';
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'shopee',
  name: 'Shopee Seller Chat',
  shortLabel: 'Shopee',
  badge: 'Shopee',
  color: '#EE4D2D',
  sapoParallel: true,
  difficulty: 'Khó (2–4 tuần Shopee Open Platform & KYC)',
  webhookPath: '/webhook/shopee',
  rules: {
    allowExternalLinks: false,
    maxImages: 3,
    replyWindowHours: null,
    supportsEchoAutoMute: true,
    warning: 'CHÍNH SÁCH SHOPEE NGHIÊM NGẶT: Cấm gửi link website ngoài sàn (sandoutfit.com) trong chat. Hệ thống đã khóa cứng allowExternalLinks = false để tự động cắt bỏ mọi URL trước khi trả lời.'
  },
  fields: [
    { key: 'partnerId', label: 'Partner ID', type: 'text', required: true, placeholder: 'VD: 2019283', hint: 'Partner ID do Shopee Open Platform cấp sau khi duyệt App.' },
    { key: 'partnerKey', label: 'Partner Key (HMAC)', type: 'password', required: true, placeholder: 'shpk...', hint: 'Dùng ký HMAC-SHA256 cho mọi API gọi Shopee Seller Chat.' },
    { key: 'shopId', label: 'Shop ID', type: 'text', required: true, placeholder: 'VD: 492817263', hint: 'Mã gian hàng Sand Outfit trên Shopee.' },
    { key: 'accessToken', label: 'Shop Access Token', type: 'password', required: true, placeholder: 'Access token OAuth Shopee...', hint: 'Cấp sau khi chủ shop ủy quyền App trên Shopee Seller Center.' }
  ],
  setupSteps: [
    'Đăng ký tài khoản Shopee Open Platform (open.shopee.com) và hoàn tất xác minh doanh nghiệp (KYC).',
    'Tạo App loại Seller In-House App → Xin quyền Seller Chat API (v2.sellerchat.send_message).',
    'Cấu hình Push Mechanism trỏ Webhook URL về (<baseUrl>/webhook/shopee) và bật sự kiện webchat_push.',
    'Ủy quyền gian hàng Sand Outfit (Shop ID) để nhận Access Token.',
    'QUAN TRỌNG: Vào Kênh Người Bán → Chat → tắt "Phân bổ chat tài khoản phụ" (Chat Distribution), nếu không API Open Platform sẽ báo lỗi shop_bound_subaccount.',
    'Hệ thống Sand OmniAI luôn bật allowExternalLinks: false ở cả lớp RAG Engine và Shopee Connector để đảm bảo 0% link ngoài sàn lọt qua.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

/**
 * Verifies Shopee Push Mechanism HMAC-SHA256 signature: HMAC-SHA256(url + "|" + rawBody, partnerKey)
 */
export function verifyWebhook({ url = '', headers = {}, rawBody = '', config = {} }) {
  const partnerKey = String(config.partnerKey || '').trim();
  const sig = String(headers.authorization || '').trim();
  if (!partnerKey) {
    return { ok: true, skippedSignature: true, reason: 'simulator_no_secret' };
  }
  if (!sig) {
    return { ok: false, status: 401, reason: 'missing_authorization_signature' };
  }
  const baseStr = `${url}|${rawBody}`;
  const expected = crypto.createHmac('sha256', partnerKey).update(baseStr, 'utf8').digest('hex');
  const valid = sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig.toLowerCase()), Buffer.from(expected.toLowerCase()));
  return valid
    ? { ok: true, status: 200, reason: 'signature_valid' }
    : { ok: false, status: 401, reason: 'signature_mismatch' };
}

/**
 * Generates Shopee v2 Shop-level API signature: HMAC-SHA256(partnerId + apiPath + timestamp + accessToken + shopId, partnerKey)
 */
export function signApiRequest({ partnerId, partnerKey, apiPath = '/api/v2/sellerchat/send_message', timestamp, accessToken = '', shopId = '' }) {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const baseStr = `${String(partnerId || '')}${apiPath}${ts}${String(accessToken || '')}${String(shopId || '')}`;
  return crypto.createHmac('sha256', String(partnerKey || '')).update(baseStr, 'utf8').digest('hex');
}

export function parseIncoming(body = {}) {
  const data = body.data && typeof body.data === 'object' ? body.data : body;
  const isStaffEcho = Boolean(data.is_seller_reply || body.isStaffEcho || data.from_id === data.shop_id);
  const convId = String(data.conversation_id || body.conversation_id || body.threadId || '').trim();
  const buyerId = String(data.buyer_id || data.from_id || convId).trim();
  const text = String(data?.content?.text || data?.text || body?.text || '').trim();
  const imageUrl = String(data?.content?.image_url || '').trim();

  return {
    channel: meta.id,
    conversationId: convId,
    shopId: String(body.shop_id || data.shop_id || '').trim(),
    threadId: convId ? (convId.startsWith('shp_') ? convId : `shp_${convId}`) : '',
    rawUserId: buyerId,
    senderName: String(data.buyer_name || body.senderName || 'Khách Shopee').trim(),
    text,
    hasUserImage: Boolean(imageUrl),
    imageUrl,
    isSelf: isStaffEcho,
    isEcho: isStaffEcho,
    timestamp: Number(body.timestamp ? body.timestamp * 1000 : Date.now()),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const convId = String(config.conversationId || config.rawUserId || 'SHOPEE_CONV_ID').replace(/^shp_/, '');
  const toId = Number(String(config.rawUserId || '0').replace(/\D/g, '')) || 0;
  // Defense-in-depth: always sanitize external URLs even if caller passed raw text
  const safeText = stripExternalLinksForPlatform(replyText || '');
  const requests = [];
  if (safeText) {
    requests.push({
      to_id: toId,
      conversation_id: convId,
      msg_type: 'text',
      content: { text: safeText }
    });
  }
  for (const url of (imageUrls || []).slice(0, meta.rules.maxImages)) {
    requests.push({
      to_id: toId,
      conversation_id: convId,
      msg_type: 'image',
      content: { image_url: url }
    });
  }
  return {
    endpoint: 'POST https://partner.shopeemobile.com/api/v2/sellerchat/send_message',
    channel: meta.id,
    externalLinksStripped: safeText !== String(replyText || ''),
    sanitizedText: safeText,
    requests
  };
}

export function buildSimulatedWebhookPayload({ threadId = 'shp_conv_554433', senderName = 'Khách Shopee Demo', text = 'có bà ba đỏ không shop', isStaffEcho = false, shopId = '492817263' } = {}) {
  const cleanConv = String(threadId).replace(/^shp_/, '');
  return {
    code: 10,
    shop_id: Number(shopId) || 492817263,
    timestamp: Math.floor(Date.now() / 1000),
    data: {
      conversation_id: cleanConv,
      shop_id: shopId,
      buyer_id: '77112233',
      buyer_name: senderName,
      is_seller_reply: Boolean(isStaffEcho),
      msg_type: 'text',
      content: { text }
    }
  };
}
