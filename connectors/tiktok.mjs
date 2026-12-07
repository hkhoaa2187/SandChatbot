/**
 * connectors/tiktok.mjs — TikTok for Business (Direct Message API) Connector
 */
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'tiktok',
  name: 'TikTok for Business',
  shortLabel: 'Tiktok for Business',
  badge: 'TikTok',
  color: '#111827',
  sapoParallel: true,
  difficulty: 'Khó (2–4 tuần TikTok Business App Review)',
  webhookPath: '/webhook/tiktok',
  rules: {
    allowExternalLinks: true,
    maxImages: 1,
    replyWindowHours: 48,
    supportsEchoAutoMute: true
  },
  fields: [
    { key: 'businessAccountId', label: 'TikTok Business Account ID', type: 'text', required: true, placeholder: 'VD: 7319201928374651', hint: 'ID tài khoản TikTok Business của Sand Outfit.' },
    { key: 'handle', label: 'TikTok Handle (@)', type: 'text', required: false, placeholder: 'VD: sandoutfit_com', hint: 'Tên kênh TikTok hiển thị trong hệ thống.' },
    { key: 'clientKey', label: 'Client Key', type: 'text', required: true, placeholder: 'aw...', hint: 'Lấy từ TikTok for Developers App.' },
    { key: 'clientSecret', label: 'Client Secret', type: 'password', required: true, placeholder: 'Secret từ TikTok Developer', hint: 'Dùng xác minh & cấp lại OAuth token.' },
    { key: 'accessToken', label: 'Business Messaging Access Token', type: 'password', required: true, placeholder: 'act...', hint: 'Token đã được TikTok duyệt scope Business Messaging.' }
  ],
  setupSteps: [
    'Đăng ký tài khoản tại developers.tiktok.com với pháp nhân doanh nghiệp của shop.',
    'Tạo App → Bật sản phẩm Business Messaging API.',
    'Khai báo Webhook Callback URL (<baseUrl>/webhook/tiktok) để nhận tin nhắn Direct Message.',
    'Nộp App Review kèm video quay màn hình quy trình CSKH tự động để xin duyệt quyền nhắn tin.',
    'Lưu ý: TikTok giới hạn cửa sổ phản hồi 48 giờ kể từ tin nhắn cuối của khách và mỗi lần chỉ đính kèm tối đa 1 ảnh.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

export function parseIncoming(body = {}) {
  const ev = body.content && typeof body.content === 'object' ? body.content : body;
  const isStaffEcho = Boolean(body.event === 'im_send_msg' && body.is_owner) || Boolean(body.isStaffEcho);
  const convId = String(ev?.conversation_id || body?.conversation_id || body?.threadId || '').trim();
  const userId = String(ev?.from_user_id || body?.from_user_id || convId).trim();
  const text = String(ev?.text || body?.text || '').trim();
  const imageUrl = String(ev?.image_url || '').trim();

  return {
    channel: meta.id,
    conversationId: convId,
    threadId: convId ? (convId.startsWith('tt_') ? convId : `tt_${convId}`) : '',
    rawUserId: userId,
    senderName: String(ev?.sender_name || body?.senderName || 'Khách TikTok').trim(),
    text,
    hasUserImage: Boolean(imageUrl),
    imageUrl,
    isSelf: isStaffEcho,
    isEcho: isStaffEcho,
    timestamp: Number(body?.create_time ? body.create_time * 1000 : Date.now()),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const convId = String(config.conversationId || config.rawUserId || 'TT_CONV_ID').replace(/^tt_/, '');
  const within48h = config.lastCustomerMsgAt
    ? (Date.now() - Number(config.lastCustomerMsgAt)) <= 48 * 3600 * 1000
    : true;
  const imgs = (imageUrls || []).slice(0, meta.rules.maxImages);
  const requests = [];
  if (replyText) {
    requests.push({
      conversation_id: convId,
      message_type: 'TEXT',
      text: { body: replyText }
    });
  }
  if (imgs.length > 0) {
    requests.push({
      conversation_id: convId,
      message_type: 'IMAGE',
      image: { url: imgs[0] }
    });
  }
  return {
    endpoint: 'POST https://business-api.tiktok.com/open_api/v1.3/business/message/send/',
    channel: meta.id,
    within48hWindow: within48h,
    maxImagesEnforced: meta.rules.maxImages,
    requests
  };
}

export function buildSimulatedWebhookPayload({ threadId = 'tt_conv_882211', senderName = 'Khách TikTok Demo', text = 'váy dạ hội dưới 1 triệu', isStaffEcho = false } = {}) {
  const cleanConv = String(threadId).replace(/^tt_/, '');
  return {
    event: isStaffEcho ? 'im_send_msg' : 'im_receive_msg',
    is_owner: Boolean(isStaffEcho),
    create_time: Math.floor(Date.now() / 1000),
    content: {
      conversation_id: cleanConv,
      from_user_id: isStaffEcho ? 'owner_sandoutfit' : `user_${cleanConv}`,
      sender_name: isStaffEcho ? 'Nhân viên TikTok' : senderName,
      message_type: 'TEXT',
      text
    }
  };
}
