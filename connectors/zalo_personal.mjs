/**
 * connectors/zalo_personal.mjs — Zalo Cá Nhân (zca-js / Zalo Web Session Adapter)
 */
import { validateFields } from './shared.mjs';

export const meta = {
  id: 'zalo_personal',
  name: 'Zalo Cá Nhân (zca-js)',
  shortLabel: 'Zalo',
  badge: 'Zalo',
  color: '#0084FF',
  sapoParallel: false,
  difficulty: 'Dễ lấy key nhưng xung đột 1-slot Zalo Web với Sapo',
  webhookPath: '/webhook/zalo-personal',
  rules: {
    allowExternalLinks: true,
    maxImages: 5,
    replyWindowHours: null,
    supportsEchoAutoMute: true,
    warning: 'CẢNH BÁO XUNG ĐỘT SAPO: Zalo cá nhân chỉ cho phép 1 phiên Zalo Web đăng nhập cùng lúc. Nếu dùng Cookie + IMEI của tài khoản đang nối trên Sapo để nối sang bot này thì tài khoản đó trên Sapo sẽ bị ĐĂNG XUẤT (out). Chỉ nên dùng cho số phụ hoặc khi shop ngắt hẳn kênh Zalo cá nhân khỏi Sapo!'
  },
  fields: [
    { key: 'accountLabel', label: 'Tên nick Zalo hiển thị', type: 'text', required: false, placeholder: 'VD: Sand Outfit / Kho Tổng Sand Outfit', hint: 'Nhãn nhận diện nick Zalo trong hub.' },
    { key: 'cookie', label: 'Zalo Web Cookie (JSON)', type: 'password', required: true, placeholder: '[{"name":"zpw_sek","value":"..."}]', hint: 'Chính là bộ Cookie trước đây lấy bằng extension trình duyệt cho node Zalo n8n.' },
    { key: 'imei', label: 'IMEI Thiết bị', type: 'text', required: true, placeholder: 'VD: 8d9e0a1b-xxxx-4xxx-xxxx-xxxxxxxxxxxx', hint: 'IMEI ghép cặp cùng Cookie trên chat.zalo.me.' },
    { key: 'userAgent', label: 'User-Agent Trình duyệt', type: 'text', required: true, placeholder: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)...', hint: 'Phải khớp chính xác trình duyệt lúc lấy Cookie để hạn chế bị checkpoint.' },
    { key: 'allowedThreadIds', label: 'Whitelist Thread ID (an toàn)', type: 'text', required: false, placeholder: 'Để trống hoặc cách nhau bởi dấu phẩy', hint: 'Giới hạn bot chỉ trả lời các threadId thử nghiệm trong giai đoạn test.' }
  ],
  setupSteps: [
    'Đăng nhập tài khoản Zalo cá nhân (KHUYẾN NGHỊ dùng số phụ chưa nối Sapo) trên chat.zalo.me.',
    'Trích xuất bộ 3 thông số: Cookie + IMEI + User-Agent (giống hệt thông số từng điền vào node Zalo của n8n).',
    'Điền Whitelist Thread ID nếu chỉ muốn bot phản hồi cho nick test nội bộ.',
    'Tuyệt đối KHÔNG dùng chung phiên Zalo Web này đồng thời trên Sapo OmniChat vì Zalo sẽ đá phiên còn lại.'
  ]
};

export function validateConfig(config) {
  return validateFields(meta, config);
}

export function parseIncoming(body = {}) {
  const msg = body.message || body;
  const isSelf = Boolean(msg?.isSelf ?? body?.isSelf ?? false);
  const threadIdRaw = String(msg?.threadId || body?.threadId || msg?.data?.uidFrom || '').trim();
  const contentObj = msg?.data?.content;
  const hasUserImage = Boolean(contentObj && typeof contentObj === 'object' && (contentObj.href || contentObj.thumb));
  const text = (
    typeof contentObj === 'object' && contentObj !== null
      ? (contentObj.title || contentObj.description || '')
      : (contentObj ?? msg?.text ?? body?.text ?? '')
  ).toString().trim();

  return {
    channel: meta.id,
    threadId: threadIdRaw ? (threadIdRaw.startsWith('zlp_') ? threadIdRaw : `zlp_${threadIdRaw}`) : '',
    rawUserId: threadIdRaw,
    senderName: String(msg?.data?.dName || body?.senderName || 'Khách Zalo Cá Nhân').trim(),
    text,
    hasUserImage,
    imageUrl: hasUserImage ? String(contentObj.href || contentObj.thumb || '') : '',
    isSelf,
    isEcho: isSelf,
    timestamp: Date.now(),
    rawEvent: body
  };
}

export function formatOutbound(replyText, imageUrls = [], config = {}) {
  const threadId = String(config.rawUserId || config.threadId || 'ZALO_THREAD_ID').replace(/^zlp_/, '');
  return {
    transport: 'zca-js (Local Socket / Simulator)',
    channel: meta.id,
    requests: [{
      action: 'sendMessage',
      threadId,
      msgType: Number(config.msgType ?? 0),
      msg: replyText,
      attachments: (imageUrls || []).slice(0, meta.rules.maxImages)
    }]
  };
}

export function buildSimulatedWebhookPayload({ threadId = 'zalo_demo_9911', senderName = 'Khách Zalo Cá Nhân Demo', text = 'có đồ cô tấm không shop', isStaffEcho = false } = {}) {
  const cleanId = String(threadId).replace(/^zlp_/, '');
  return {
    message: {
      threadId: cleanId,
      isSelf: Boolean(isStaffEcho),
      type: 0,
      data: {
        content: text,
        dName: isStaffEcho ? 'Chủ Shop (Zalo)' : senderName,
        uidFrom: cleanId
      }
    }
  };
}
