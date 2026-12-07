/**
 * connectors/website.mjs — Website sandoutfit.com Live Chat Widget Connector
 */
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'website',
  name: 'Website sandoutfit.com',
  shortLabel: 'Website',
  badge: 'Web',
  color: '#0F766E',
  sapoParallel: true,
  difficulty: 'Rất dễ (Không cần duyệt — gắn mã nhúng là chạy ngay)',
  webhookPath: '/api/v1/chat',
  rules: {
    allowExternalLinks: true,
    maxImages: 5,
    replyWindowHours: null,
    supportsEchoAutoMute: true
  },
  fields: [
    { key: 'domain', label: 'Tên miền Website', type: 'text', required: true, placeholder: 'https://sandoutfit.com', hint: 'Tên miền gốc được phép gọi API chat widget (CORS).' },
    { key: 'widgetTitle', label: 'Tiêu đề khung Chat', type: 'text', required: false, placeholder: 'Trợ lý AI Sand Outfit', hint: 'Tên hiển thị trên góc dưới phải của website.' },
    { key: 'apiSecret', label: 'Public Widget Key (tùy chọn)', type: 'password', required: false, placeholder: 'sand_web_pub_...', hint: 'Dùng phân biệt site chính với site staging nếu cần.' }
  ],
  setupSteps: [
    'Không cần xin phép Meta, Zalo hay TikTok — chạy ngay 100% do Sand Outfit tự chủ hạ tầng.',
    'Copy đoạn mã <script> nhúng ở bên dưới dán vào phần Footer / Theme của website sandoutfit.com.',
    'Tin nhắn từ khách truy cập web bắn trực tiếp về POST /api/v1/chat và hiển thị ngay trong mục Hội thoại của Sand OmniAI.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

export function buildEmbedSnippet(baseUrl = 'http://127.0.0.1:3456', config = {}) {
  const cleanBase = String(baseUrl || 'http://127.0.0.1:3456').replace(/\/+$/, '');
  const title = String(config.widgetTitle || 'Trợ lý AI Sand Outfit').replace(/"/g, '&quot;');
  return `<script>
  window.SandOmniWidget = {
    endpoint: "${cleanBase}/api/v1/chat",
    title: "${title}",
    primaryColor: "#0F766E"
  };
</script>`;
}

export function parseIncoming(body = {}) {
  const sid = String(body.sessionId || body.threadId || body.visitorId || 'web_guest_1').trim();
  return {
    channel: meta.id,
    threadId: sid.startsWith('web_') ? sid : `web_${sid}`,
    rawUserId: sid,
    senderName: String(body.senderName || body.visitorName || 'Khách Website').trim(),
    text: String(body.text || body.message || '').trim(),
    hasUserImage: Boolean(body.imageBase64 || body.imageUrl),
    imageUrl: String(body.imageUrl || '').trim(),
    isSelf: Boolean(body.isStaffEcho || body.isSelf),
    isEcho: Boolean(body.isStaffEcho || body.isSelf),
    timestamp: Date.now(),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = []) {
  return {
    endpoint: 'HTTP JSON Response (/api/v1/chat)',
    channel: meta.id,
    payload: {
      replyText,
      imageUrls: (imageUrls || []).slice(0, meta.rules.maxImages)
    }
  };
}

export function buildSimulatedWebhookPayload({ threadId = 'web_visitor_101', senderName = 'Khách Website Demo', text = 'dạ bên shop có tứ thân không ạ', isStaffEcho = false } = {}) {
  return {
    sessionId: String(threadId).replace(/^web_/, ''),
    senderName: isStaffEcho ? 'Admin Website' : senderName,
    text,
    isStaffEcho: Boolean(isStaffEcho),
    pageUrl: 'https://sandoutfit.com/'
  };
}
