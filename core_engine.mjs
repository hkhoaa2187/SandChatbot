/**
 * core_engine.mjs — Pure Node.js RAG, Policy, Echo Guard, Auto-Mute & Handoff Engine
 * Extracted cleanly from sandoutfit_zalo_chatbot.json (Zero n8n runtime dependency).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_STATE_FILE = path.join(__dirname, 'bot_state_local_test.json');
export const defaultStaticStore = { mutedThreads: {}, queues: {}, recentBotReplies: {}, lastTopK: {}, pendingHandoff: {} };

export const VISION_PROMPT = "Phân tích ảnh khách gửi và trả về DUY NHẤT 1 JSON hợp lệ (không giải thích):\n{\"is_outfit\": true/false, \"image_type\": \"costume|invoice_or_bill|chat_screenshot|meme_or_text|other\", \"is_sand_outfit\": true/false, \"sku\": \"mã SP nếu thấy hoặc rỗng\", \"type\": \"1 loại trang phục chính (phân biệt rõ: áo tứ thân / yếm váy đụp, áo bà ba, áo dài, việt phục/nhật bình, cổ trang/hán phục, dân tộc, hay váy múa hiện đại)\", \"color\": \"1 màu chủ đạo của trang phục\", \"material\": \"chất liệu nếu rõ hoặc rỗng\", \"gender\": \"nữ|nam|trẻ em\", \"summary\": \"mô tả 1 câu\"}\nQUY TẮC BẮT BUỘC:\n- is_outfit = false nếu ảnh là hóa đơn, thỏa thuận thuê, bill chuyển khoản, CCCD/giấy tờ, chụp màn hình tin nhắn (Zalo/Messenger), văn bản, meme, ảnh phong cảnh, đồ ăn hoặc KHÔNG có trang phục/đạo cụ.\n- Nếu ảnh mặc áo yếm/cánh tiên/tứ thân phối váy đụp hoặc mấn đội đầu kiểu truyền thống Việt Nam, ghi type là \"áo tứ thân\" hoặc \"yếm\", KHÔNG gọi nhầm thành \"váy múa\".\n- is_sand_outfit = true chỉ khi is_outfit = true VÀ có logo 'SAND', 'Trang Phục Biểu Diễn SAND', nền studio xám/trắng xám Sand Outfit hoặc 'sandoutfit.com'.";

export function stripDiacriticsForSearch(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/**
 * Phân biệt sản phẩm Trẻ em vs Người lớn dựa trên cấu trúc kho Sand Outfit:
 * - Mã SKU bắt đầu bằng K (KHM, KTN, KMB, KBL...) là đồ Trẻ em.
 * - Danh mục chứa "TRẺ EM" hoặc tên/tag có "trẻ em / mầm non / cấp 1 / bé trai / bé gái / cho bé"
 *   (loại trừ tên nhân vật người lớn như "Cô Bé Lọ Lem", "Cô Bé Quàng Khăn Đỏ").
 */
export function isKidsProduct(p) {
  if (!p) return false;
  const sku = String(p.sku || '').trim().toUpperCase();
  const cNfc = String(p.c || '').toLowerCase();
  const nNfc = String(p.n || '').toLowerCase()
    .replace(/cô\s+bé\s+lọ\s+lem|cô\s+bé\s+quàng\s+khăn\s+đỏ|chú\s+bé|cậu\s+bé/gi, '');
  const tNfc = String(p.t || '').toLowerCase();
  if (/^K[A-Z]{1,4}\d+/.test(sku)) return true;
  if (cNfc.includes('trẻ em')) return true;
  if (/(?:trẻ\s+em|mầm\s+non|cấp\s*1|cho\s+bé|bé\s+trai|bé\s+gái)/i.test(nNfc + ' ' + tNfc)) return true;
  return false;
}

export function shortName(rawName, maxLen = 40) {
  let s = String(rawName || '').normalize('NFC').trim();
  if (!s) return 'Mẫu Sand Outfit';
  const isSet = /outfit\s+(?:phối\s+sẵn|cặp)/i.test(s);
  s = s.replace(/^OUTFIT\s+(?:PHỐI\s+SẴN|CẶP)\s*(?:[-–:]\s*)?\(?/i, '').replace(/\)\s*$/, '').trim();
  s = s.replace(/^[A-Z]{2,5}\d{3,5}[A-Z]?\s*[-–:]?\s*/i, '').replace(/^[-–:(\s]+/, '').trim();
  s = s.replace(/\s*\(kèm[^)]*\)/gi, '').replace(/\s*phối\s*\)/gi, '').replace(/\s*phối\s*$/i, '').trim();
  s = s.replace(/\s+/g, ' ');
  if (isSet && s.length < maxLen - 6) s += ' (Set)';
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
    s = cut || s.slice(0, maxLen);
  }
  const stripped = s.replace(/\s*\([^)]*$/, '').trim();
  if (stripped.length >= 6) s = stripped;
  else s = s.replace(/\(/g, '').trim();
  s = s.replace(/\s*[-–,/]\s*$/, '').trim();
  return s || 'Mẫu Sand Outfit';
}

export function shortPrice(p) {
  if (p && typeof p.p === 'number' && p.p > 0) {
    if (p.p_max && p.p_max > p.p && (p.p_max <= p.p * 15 || String(p.g || '').includes('|'))) return `${p.p}k (set ${p.p_max}k)`;
    return `${p.p}k`;
  }
  if (p && typeof p.buy === 'number' && p.buy > 0) {
    return `bán ${p.buy}k`;
  }
  const m = String(p?.g || '').match(/(\d+)\s*k\b/i);
  return m ? `${m[1]}k` : 'liên hệ';
}

export function toFullImageUrl(imgPath) {
  const s = String(imgPath || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://cdn.hstatic.net/products/200000774833/${s.replace(/^\/+/, '')}`;
}

export function toFullProductUrl(u) {
  const s = String(u || '').trim();
  if (!s) return 'https://sandoutfit.com';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://sandoutfit.com/products/${s.replace(/^\/+/, '')}`;
}

/**
 * Strip external website URLs (sandoutfit.com / http links) for strict marketplace channels like Shopee.
 * Keeps Vietnamese phrasing natural without dangling colons, prepositions, or empty parentheses.
 */
export function stripExternalLinksForPlatform(text) {
  let out = String(text || '');
  if (!out) return '';
  out = out
    .replace(/\n?[^\n]*(?:xem thêm toàn bộ mẫu tại|xem thêm mẫu tại)\s*:?\s*https?:\/\/[^\s]+[^\n]*/gi, '')
    .replace(/,?\s*xem thêm tại\s*https?:\/\/[^\s]+\s*(?:nha|ạ)?/gi, ' nha')
    .replace(/Bạn có thể xem trực tiếp trên link này nha\s*https?:\/\/[^\s]+\s*(?:hoặc\s*)?/gi, 'Bạn có thể ')
    .replace(/bạn xem thêm toàn bộ danh mục tại\s*https?:\/\/[^\s]+\s*(?:hoặc)?/gi, 'bạn')
    .replace(/,?\s*(?:chi tiết các món trong set bạn xem|xem chi tiết|bạn xem chi tiết)\s*(?:tại|ở)\s*https?:\/\/[^\s]+/gi, '')
    .replace(/,\s*(?:bên em|shop)\s*xem chi tiết/gi, '')
    .replace(/\(?\s*https?:\/\/[^\s)]+\s*\)?/gi, '')
    .replace(/\bsandoutfit\.com(?:\/[^\s)]*)?/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/(?:nha\s+){2,}/gi, 'nha ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/^[,:\s]+$/g, ''))
    .filter((line, idx, arr) => !(line === '' && (idx === 0 || idx === arr.length - 1)))
    .join('\n')
    .trim();
  return out;
}

function normNfc(s) {
  return String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function loadEngineState(stateFile, staticStore) {
  let st = null;
  try {
    if (stateFile && fs.existsSync(stateFile)) {
      st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    }
  } catch {}
  if (!st || typeof st !== 'object') {
    st = {
      mutedThreads: staticStore.mutedThreads || {},
      queues: staticStore.queues || {},
      recentBotReplies: staticStore.recentBotReplies || {},
      lastTopK: staticStore.lastTopK || {},
      pendingHandoff: staticStore.pendingHandoff || {}
    };
  }
  if (!st.mutedThreads || typeof st.mutedThreads !== 'object') st.mutedThreads = {};
  if (!st.queues || typeof st.queues !== 'object') st.queues = {};
  if (!st.recentBotReplies || typeof st.recentBotReplies !== 'object' || Array.isArray(st.recentBotReplies)) {
    st.recentBotReplies = {};
  }
  if (!st.lastTopK || typeof st.lastTopK !== 'object') st.lastTopK = {};
  if (!st.pendingHandoff || typeof st.pendingHandoff !== 'object') st.pendingHandoff = {};
  return st;
}

function saveEngineState(stateFile, staticStore, st) {
  staticStore.mutedThreads = st.mutedThreads;
  staticStore.queues = st.queues;
  staticStore.recentBotReplies = st.recentBotReplies;
  staticStore.lastTopK = st.lastTopK;
  staticStore.pendingHandoff = st.pendingHandoff;
  try {
    if (stateFile) fs.writeFileSync(stateFile, JSON.stringify(st), 'utf8');
  } catch {}
}

/**
 * Checks Echo Guard, Auto-Mute 12h on staff replies, /bot on, /bot off, and whitelist rules.
 * Accepts either normalized { threadId, text, hasUserImage, isSelf } or legacy Zalo-like event shape.
 */
export function checkMuteAndEcho(input, { stateFile = DEFAULT_STATE_FILE, staticStore = defaultStaticStore, allowedThreads = [] } = {}) {
  const j = input && typeof input === 'object' ? input : {};
  const threadId = String(
    j.threadId ?? j.message?.threadId ?? j.data?.threadId ?? j.message?.data?.uidFrom ?? j.uidFrom ?? j.data?.uidFrom ?? ''
  ).trim();
  const isSelf = Boolean(j.isSelf ?? j.message?.isSelf ?? j.data?.isSelf ?? false);
  const contentObj = j.message?.data?.content;
  const hasUserImage = Boolean(
    j.hasUserImage ?? (contentObj && typeof contentObj === 'object' && (contentObj.href || contentObj.thumb))
  );
  const rawText = (
    j.text !== undefined
      ? j.text
      : (typeof contentObj === 'object' && contentObj !== null
          ? (contentObj.title || contentObj.description || '')
          : (contentObj ?? j.data?.content ?? j.content ?? (typeof j.message === 'string' ? j.message : '') ?? ''))
  ).toString().normalize('NFC').trim();

  if (!threadId) return { allowed: false, reason: 'missing_thread_id', threadId };
  if (!rawText && !hasUserImage) return { allowed: false, reason: 'empty_message', threadId };

  const now = Date.now();
  const state = loadEngineState(stateFile, staticStore);
  let stateDirty = false;
  const cmd = rawText.toLowerCase();

  if (cmd === '/bot on') {
    delete state.mutedThreads[threadId];
    delete state.queues[threadId];
    if (state.pendingHandoff) delete state.pendingHandoff[threadId];
    saveEngineState(stateFile, staticStore, state);
    return { allowed: false, reason: 'command_bot_on', threadId };
  }
  if (cmd === '/bot off') {
    state.mutedThreads[threadId] = { reason: 'manual_off', mutedAt: now, expiresAt: 0 };
    delete state.queues[threadId];
    if (state.pendingHandoff) delete state.pendingHandoff[threadId];
    saveEngineState(stateFile, staticStore, state);
    return { allowed: false, reason: 'command_bot_off', threadId };
  }

  if (isSelf) {
    const recentList = Array.isArray(state.recentBotReplies[threadId]) ? state.recentBotReplies[threadId] : [];
    const validRecent = recentList.filter(r => r && (now - (r.ts || 0)) < 180000);
    if (validRecent.length !== recentList.length) {
      state.recentBotReplies[threadId] = validRecent;
      stateDirty = true;
    }

    const normIn = normNfc(rawText);
    const isBotTextEcho =
      rawText.includes('[BOT]') ||
      (normIn && validRecent.some(r => normNfc(r.text) === normIn));
    const isBotImageEcho =
      !normIn && hasUserImage && validRecent.some(r => r.hasImage && (now - (r.ts || 0)) < 45000);

    if (isBotTextEcho || isBotImageEcho) {
      if (stateDirty) saveEngineState(stateFile, staticStore, state);
      return { allowed: false, reason: 'echo_guard', threadId };
    }

    state.mutedThreads[threadId] = {
      reason: 'staff_replied',
      mutedAt: now,
      expiresAt: now + 12 * 3600 * 1000
    };
    delete state.queues[threadId];
    if (state.pendingHandoff) delete state.pendingHandoff[threadId];
    saveEngineState(stateFile, staticStore, state);
    return { allowed: false, reason: 'staff_auto_mute_12h', threadId };
  }

  const normalizedAllowed = Array.isArray(allowedThreads)
    ? allowedThreads.map(x => String(x).trim()).filter(Boolean)
    : [];
  if (normalizedAllowed.length > 0 && !normalizedAllowed.includes(threadId)) {
    if (stateDirty) saveEngineState(stateFile, staticStore, state);
    return { allowed: false, reason: 'not_in_whitelist', threadId };
  }

  const muteEntry = state.mutedThreads[threadId];
  if (muteEntry) {
    const expired = typeof muteEntry === 'object' && muteEntry.expiresAt > 0 && now >= muteEntry.expiresAt;
    if (!expired) {
      if (stateDirty) saveEngineState(stateFile, staticStore, state);
      return { allowed: false, reason: 'thread_muted', threadId, muteEntry };
    }
    delete state.mutedThreads[threadId];
    stateDirty = true;
  }

  if (stateDirty) saveEngineState(stateFile, staticStore, state);
  return { allowed: true, reason: 'ok', threadId, rawText, hasUserImage };
}

/**
 * Permanently mutes a thread on SILENT_HANDOFF until staff runs /bot on.
 */
export function mutePermanently({ threadId, senderName = 'Khách hàng', chatInput = '', stateFile = DEFAULT_STATE_FILE, staticStore = defaultStaticStore }) {
  const tid = String(threadId || '').trim();
  const now = Date.now();
  if (tid) {
    const state = loadEngineState(stateFile, staticStore);
    state.mutedThreads[tid] = { reason: 'silent_handoff', mutedAt: now, expiresAt: 0 };
    saveEngineState(stateFile, staticStore, state);
  }
  return {
    threadId: tid,
    mutedPermanently: Boolean(tid),
    senderName: senderName || 'Khách hàng',
    chatInput: chatInput || ''
  };
}

/**
 * Formats internal staff notification for SILENT_HANDOFF, enforcing Zero-Leak target check.
 */
export function buildStaffNotice({ threadId, senderName = 'Khách hàng', chatInput = '', channel = 'zalo_oa', pageLabel = '', staffThreadId = '', msgType = 1, reason = '', stateFile = DEFAULT_STATE_FILE }) {
  const customerThreadId = String(threadId || '').trim();
  const cleanStaffId = String(staffThreadId || process.env.SAND_STAFF_GROUP_ID || '').trim();
  const rawText = String(chatInput || '').replace(/\[Khách gửi ảnh[\s\S]*?\]/g, '').trim();
  const cleanReason = String(reason || '').trim();

  let recentSample = '';
  try {
    if (stateFile && fs.existsSync(stateFile)) {
      const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const items = st?.lastTopK?.[customerThreadId]?.items || [];
      if (items.length > 0) {
        const it = items[0];
        recentSample = `${it.sku || ''} ${it.sn || it.n || ''} (${it.gp || it.g || ''})`.trim();
      }
    }
  } catch {}

  const channelNames = {
    facebook: 'Facebook Messenger',
    zalo_oa: 'Zalo OA (ZOA)',
    zalo_personal: 'Zalo Cá Nhân',
    tiktok: 'TikTok for Business',
    shopee: 'Shopee Chat',
    website: 'Website sandoutfit.com'
  };
  const channelBadge = channelNames[channel] || channel || 'Kênh chat';
  const isValidStaffTarget = Boolean(cleanStaffId) && cleanStaffId !== customerThreadId;

  return {
    canNotifyStaff: isValidStaffTarget,
    staffThreadId: cleanStaffId,
    customerThreadId,
    channel,
    pageLabel,
    reason: cleanReason || 'UNHANDLED_OR_HANDOFF',
    needsTraining: true,
    msgType: Number.isNaN(Number(msgType)) ? 1 : Number(msgType),
    staffMessage:
      `[BOT] 🔔 BÀN GIAO NHÂN VIÊN (SMART INTAKE)\n` +
      `• Kênh: ${channelBadge}${pageLabel ? ` — ${pageLabel}` : ''}\n` +
      `• Khách hàng: ${senderName}\n` +
      `• Thread ID: ${customerThreadId}\n` +
      (cleanReason ? `• Lý do / Phân loại case: ${cleanReason}\n` : '') +
      (recentSample ? `• Mẫu khách vừa xem: ${recentSample}\n` : '') +
      `• Thông tin khách gửi: "${rawText || '(Gửi ảnh / yêu cầu đặt)'}"\n` +
      `👉 Bot đã IM LẶNG hoàn toàn với khách (lưu log để train lại sau). Nhắn /bot on khi xong để bật lại bot.`
  };
}

/**
 * Parses Gemini / Fast-Path JSON output, filters allowed image URLs, strips banned external links for Shopee,
 * and records recent bot replies in state for Echo Guard.
 */
export function parseAndSanitizeReply({ rawReply, preJson = {}, threadId = '', msgType = 0, stateFile = DEFAULT_STATE_FILE, staticStore = defaultStaticStore, channelPolicy = {} }) {
  const raw = String(rawReply || '').trim();
  const tid = String(threadId || preJson.threadId || '').trim();

  function normalizeImageUrl(u) {
    let s = String(u || '').trim();
    if (!s) return '';
    if (s.startsWith('//')) s = 'https:' + s;
    else if (s.startsWith('http://')) s = 'https://' + s.slice(7);
    return s.replace(/ /g, '%20');
  }

  const allowedImgs = new Set([
    ...(preJson.topProducts || []).flatMap(p => [...(Array.isArray(p.imgs) ? p.imgs : []), p.full_img]),
    ...(Array.isArray(preJson.policyImageUrls) ? preJson.policyImageUrls : [])
  ].map(normalizeImageUrl).filter(Boolean));

  let messageText = raw;
  let imageUrls = [];

  try {
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') {
      messageText = String(parsed.message || parsed.reply || parsed.text || '').trim();
      if (Array.isArray(parsed.image_urls)) {
        imageUrls = parsed.image_urls.map(normalizeImageUrl).filter(Boolean);
      }
    }
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const parsed2 = JSON.parse(m[0]);
        messageText = String(parsed2.message || parsed2.reply || '').trim();
        if (Array.isArray(parsed2.image_urls)) {
          imageUrls = parsed2.image_urls.map(normalizeImageUrl).filter(Boolean);
        }
      } catch {}
    }
  }

  if (preJson.queryMode === 'POLICY_OR_CHAT') {
    const policyAllowed = new Set((Array.isArray(preJson.policyImageUrls) ? preJson.policyImageUrls : []).map(normalizeImageUrl).filter(Boolean));
    imageUrls = policyAllowed.size > 0 ? imageUrls.filter(u => policyAllowed.has(u)) : [];
  } else if (allowedImgs.size > 0 && imageUrls.length > 0) {
    imageUrls = imageUrls.filter(u => allowedImgs.has(u));
  } else if (allowedImgs.size === 0) {
    imageUrls = [];
  }

  const looksLikeApologyOrPolicy = /(?:xin\s+lỗi|tiếp\s+nhận\s+thông\s+tin|phản\s+hồi\s+chậm|mong\s+(?:bạn|khách)\s+thông\s+cảm|gọi\s+hotline|số\s+hotline|gửi\s+mã\s+đơn|cung\s+cấp\s+dịch\s+vụ|bán\s+và\s+cho\s+thuê|đặt\s+may\s+theo\s+yêu\s+cầu|bộ\s+phận\s+sản\s+xuất)/i.test(messageText);
  const hasNumberedProductList = /(?:^|\n)\s*1\.\s+[^\n]+(?:\n\s*2\.\s+|—\s*\d+k)/i.test(messageText);
  const hasVisualProductMatchText = preJson.hasUserImage === true && /(?:sandoutfit\.com\/products|giá\s+thuê\s+\d+k)/i.test(messageText);
  if ((preJson.queryMode === 'RAG_TOP5' || preJson.hasUserImage === true) && preJson.queryMode !== 'POLICY_OR_CHAT' && preJson.queryMode !== 'NON_OUTFIT_IMAGE' && preJson.queryMode !== 'SMART_INTAKE_ASK' && !looksLikeApologyOrPolicy && (hasNumberedProductList || hasVisualProductMatchText) && imageUrls.length === 0 && Array.isArray(preJson.top5Products) && preJson.top5Products.length > 0) {
    imageUrls = [...new Set(preJson.top5Products.map(p => normalizeImageUrl(p.full_img)).filter(Boolean))].slice(0, 4);
  }
  if (!messageText) {
    messageText = raw.replace(/\r?\n\s*(?:https?:\/\/)?(?:cdn|product)\.hstatic\.net[^\s]*/gi, '').trim();
  }
  messageText = messageText.replace(/(?:^|\n)[^\n]*?(?:cdn|product)\.hstatic\.net[^\n]*/gi, '').trim();

  if (channelPolicy && channelPolicy.allowExternalLinks === false) {
    messageText = stripExternalLinksForPlatform(messageText);
  }

  const quickActions = (preJson.queryMode === 'RAG_TOP5' && !preJson.fastPathReply && Array.isArray(preJson.top5Products))
    ? preJson.top5Products.slice(0, 4).map((p, idx) => ({
        title: `${idx + 1}. ${p.sn || p.n} (${p.gp || 'giá'})`,
        payload: String(idx + 1)
      }))
    : [];
  if (preJson.hasMore) quickActions.push({ title: 'Xem thêm mẫu khác', payload: 'xem thêm' });

  const finalImgs = [...new Set(imageUrls)].slice(0, Number(channelPolicy?.maxImages || 4));
  try {
    const st = loadEngineState(stateFile, staticStore);
    if (!st.recentBotReplies) st.recentBotReplies = {};
    const list = Array.isArray(st.recentBotReplies[tid]) ? st.recentBotReplies[tid] : [];
    const norm = messageText.toLowerCase().replace(/\s+/g, ' ').trim();
    if (norm || finalImgs.length > 0) list.push({ text: norm, hasImage: finalImgs.length > 0, ts: Date.now() });
    st.recentBotReplies[tid] = list.slice(-15);
    saveEngineState(stateFile, staticStore, st);
  } catch {}

  return {
    threadId: tid,
    msgType: Number.isNaN(Number(msgType)) ? 0 : Number(msgType),
    replyText: messageText,
    hasImage: finalImgs.length > 0,
    image_urls: finalImgs,
    quickActions
  };
}

/**
 * Builds the system prompt passed to Gemini AI Agent, respecting channel-specific policies (e.g., Shopee no-link rule).
 */
/**
 * Sanitizes conversation history for Gemini generateContent:
 * - Drops leading 'model' turns (Gemini requires contents[0].role === 'user')
 * - Merges consecutive same-role turns with '\n' so roles strictly alternate user/model
 * - Appends current userText cleanly (merging if last history turn is also 'user')
 */
export function sanitizeGeminiContents(history = [], userText = '') {
  const rawList = [];
  for (const h of (Array.isArray(history) ? history.slice(-12) : [])) {
    const txt = String(h?.text || h?.content || '').trim();
    if (!txt) continue;
    const role = h?.role === 'model' ? 'model' : 'user';
    rawList.push({ role, text: txt });
  }
  while (rawList.length > 0 && rawList[0].role === 'model') {
    rawList.shift();
  }
  const merged = [];
  for (const item of rawList) {
    const last = merged[merged.length - 1];
    if (last && last.role === item.role) {
      last.parts[0].text += '\n' + item.text;
    } else {
      merged.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }
  const curTxt = String(userText || '').trim();
  if (curTxt) {
    const last = merged[merged.length - 1];
    if (last && last.role === 'user') {
      last.parts[0].text += '\n' + curTxt;
    } else {
      merged.push({ role: 'user', parts: [{ text: curTxt }] });
    }
  }
  return merged;
}

export function buildAgentSystemPrompt(preJson, channelPolicy = {}) {
  const linkRule = (channelPolicy && channelPolicy.allowExternalLinks === false)
    ? '\n5. QUY TẮC KÊNH SHOPEE: TUYỆT ĐỐI KHÔNG chèn bất kỳ link website ngoài sàn nào (không ghi sandoutfit.com hay http/https) trong câu trả lời vì sẽ vi phạm chính sách Shopee.'
    : '';
  const faqHintBlock = (preJson.queryMode === 'POLICY_OR_CHAT' && preJson.trainedFaqHint)
    ? `\n=== MẪU TRẢ LỜI CHUẨN SAND OUTFIT CHO CÂU HỎI NÀY (ƯU TIÊN BÁM SÁT ĐÚNG THÔNG TIN) ===\n${preJson.trainedFaqHint}\n`
    : '';
  const historySummaryBlock = preJson.recentHistorySummary
    ? `\n=== LỊCH SỬ TIN NHẮN GẦN NHẤT CỦA KHÁCH NÀY (BẮT BUỘC GHI NHỚ NGỮ CẢNH) ===\n${preJson.recentHistorySummary}\n`
    : '';
  const bk = preJson.extractedBooking || {};
  const bookingProvidedParts = [];
  if (bk.qty) bookingProvidedParts.push(`- Số lượng khách đã báo: ${bk.qty}`);
  if (bk.date) bookingProvidedParts.push(`- Ngày lấy/sử dụng khách đã báo: ${bk.date}`);
  if (bk.size) bookingProvidedParts.push(`- Size/số đo khách đã báo: ${bk.size}`);
  const bookingContextBlock = bookingProvidedParts.length > 0
    ? `\n=== THÔNG TIN KHÁCH ĐÃ CUNG CẤP SẴN TRONG TIN NHẮN (TUYỆT ĐỐI KHÔNG HỎI LẠI) ===\n${bookingProvidedParts.join('\n')}\n-> BẮT BUỘC ghi nhận thông tin trên trong câu trả lời và CHỈ hỏi thông tin còn thiếu (tuyệt đối KHÔNG hỏi lại "cần thuê mấy bộ / số lượng bao nhiêu" nếu khách đã báo số lượng, KHÔNG hỏi lại "ngày mấy lấy" nếu khách đã báo ngày).\n`
    : '';
  return `=== KIẾN THỨC NỀN: QUY TẮC ỨNG XỬ & SKILL TƯ VẤN (skill.md) ===
${preJson.skillMd || ''}

=== KIẾN THỨC NỀN: THÔNG TIN DOANH NGHIỆP & CHÍNH SÁCH (data_company.md) ===
${preJson.dataCompanyMd || ''}
${faqHintBlock}${historySummaryBlock}${bookingContextBlock}

=== NGỮ CẢNH RAG TỪ KHO & WEBSITE ===
- queryMode: ${preJson.queryMode}
- Mẫu khách vừa xem gần nhất (Trí nhớ phiên): ${preJson.activeMemorySummary || 'chưa có'}
- Từ khóa & đặc điểm nhận diện: ${JSON.stringify(preJson.detectedKeywords || {})}
- Tổng mẫu khớp trong kho: ${preJson.matchedCount || 0}
- Còn mẫu để "xem thêm" nữa không: ${preJson.hasMore ? 'CÓ' : 'KHÔNG'}
- Khoảng giá thuê các mẫu khớp: ${preJson.priceRange || 'chưa rõ'}
- Link bộ sưu tập gợi ý: ${(channelPolicy?.allowExternalLinks === false) ? '(kênh không cho phép gửi link ngoài)' : (preJson.browseUrl || preJson.parentCollectionUrl || 'không có')}

=== DANH MỤC CHÍNH THỨC TRÊN SAND OUTFIT (matchedCollections) ===
${preJson.matchedCollectionsJson || '[]'}

=== TOP 4 MẪU PHÙ HỢP NHẤT (TÊN NGẮN GỌN "sn" + GIÁ THUÊ "gp") ===
${preJson.top5ProductsJson || '[]'}

=== QUY TẮC BẮT BUỘC CHỐNG BỊA NỘI DUNG, HIỂN THỊ GỌN & ĐỊNH DẠNG ĐẦU RA ===
1. NGHIÊM CẤM BỊA NỘI DUNG & BỊA LINK TUYỆT ĐỐI:
   - Chỉ được dùng NGUYÊN VĂN url/ảnh từ matchedCollections, browseUrl, hoặc full_url / full_img từ top5ProductsJson.
   - TUYỆT ĐỐI KHÔNG tự suy đoán hay bịa giá, bịa size, bịa số lượng tồn kho, bịa chất liệu, bịa chính sách, hoặc tự ghép ảnh/thông tin không có thật trong dữ liệu được cung cấp.
2. XỬ LÝ THEO queryMode:
   - Nếu queryMode === "GENERAL_CATEGORY": Dùng đúng link đầu tiên trong matchedCollections. Trả lời ngắn gọn tự nhiên kèm link và CHỈ hỏi thêm thông tin còn thiếu (ngày lấy, hoặc số lượng nếu khách chưa báo). Để "image_urls": [].
   - Nếu queryMode === "RAG_TOP5": Liệt kê ngắn gọn tối đa 4 mẫu theo đúng dạng:
     1. [sn] — [gp]
     2. [sn] — [gp]
     ...
     Kèm lời mời: "ưng mẫu nào nhắn số 1-4 em gửi link chi tiết${preJson.hasMore ? ', hoặc nhắn xem thêm để xem tiếp nha' : ' nha'}"${(channelPolicy?.allowExternalLinks !== false && preJson.browseUrl) ? '\nXem thêm toàn bộ mẫu tại: ' + preJson.browseUrl : ''}. KHÔNG bao giờ đặt dấu ngoặc đơn () hay dấu phẩy/chấm sát ngay sau URL (luôn chừa khoảng trắng hoặc xuống dòng sau link). Đặt 4 ảnh thật (full_img) vào "image_urls". TUYỆT ĐỐI không in mã SKU hay chuỗi giá dài dòng.
   - Nếu queryMode === "SPECIFIC_EXACT": Báo giá thuê (gp) ngắn gọn — lưu ý "(set XXXk)" là TỔNG GIÁ THUÊ CẢ SET (tuyệt đối không nói là giá mua), và nếu có chuỗi các món trong g thì báo đúng giá thuê từng món trong g (nếu khách hỏi mua lẻ thì nhắc mua đứt nhận may đo từ 10 bộ trở lên ạ), kèm full_url và 1–2 full_img thật vào "image_urls".
   - Nếu queryMode === "NO_EXACT_MATCH": Báo trung thực là hiện chưa thấy mẫu khớp đúng tiêu chí màu/tầm giá đó, mời khách xem thêm danh mục tại browseUrl (nếu có) hoặc nới nhẹ màu sắc/tầm giá; để "image_urls": [].
   - Nếu queryMode === "POLICY_OR_CHAT": Trả lời chính sách từ data_company.md / mẫu trả lời chuẩn, hoặc chào lại thân thiện + hỏi khách đang tìm trang phục gì nếu khách chỉ chào/gọi shop (vd: "hello", "alo", "shop ơi", "dạ shop ơi", "cảm ơn"). TUYỆT ĐỐI để "image_urls": [] (không bao giờ gửi ảnh sản phẩm khi đang xin lỗi/trả lời chính sách/tư vấn chung).
3. BÀN GIAO NHÂN VIÊN (POLITE_HANDOFF / SILENT_HANDOFF — LỆNH BẮT BUỘC):
   - BẤT KỲ CASE YÊU CẦU CỤ THỂ NÀO KHÔNG THỂ LÀM ĐƯỢC, KHÔNG CHẮC CHẮN 100%, HOẶC THIẾU DỮ LIỆU ĐỂ TRẢ LỜI CHÍNH XÁC: BẮT BUỘC trả về DUY NHẤT chuỗi POLITE_HANDOFF (không bọc JSON, không tự bịa câu trả lời) để hệ thống gửi câu tiếp nhận khôn khéo cho khách trước khi tắt bot và chuyển nhân viên + báo group nhân viên train lại sau. (NGOẠI TRỪ câu chào hỏi/gọi shop/cảm ơn đơn giản như "shop ơi", "dạ shop ơi", "hello", "alo" — luôn chào lại thân thiện và hỏi khách tìm đồ gì).
   - Trả về DUY NHẤT chuỗi SILENT_HANDOFF cho các trường hợp check kho/giữ đồ/đặt cọc đã đủ ngày + số lượng, hoặc khách gửi ảnh không khớp/link ngoài.
   - Cụ thể các trường hợp bắt buộc bàn giao nhân viên:
     * Khách đã cung cấp ngày lấy + số lượng để check kho/giữ đồ/đặt cọc.
     * Khách hỏi thêm ảnh thật, góc chụp khác, cận cảnh của mẫu đang xem hoặc hỏi chi tiết/size/độ tuổi cụ thể của mẫu mà dữ liệu không ghi rõ.
     * Khách gửi ảnh tìm mẫu nhưng matchedCount === 0.
     * Ship tỉnh ngoài bảng giá chuẩn, đặt may/mua sỉ >= 10 bộ, chiết khấu đoàn, khiếu nại, phụ kiện lẻ không có giá, hoặc đổi trả/đổi size.
     * Khách gửi link video/mạng xã hội ngoài (YouTube, TikTok, Facebook...), nhờ phối đồ theo bài hát/clip, hoặc bất kỳ câu hỏi nào nằm ngoài phạm vi data_company.md và top5ProductsJson mà bot không thể tự xử lý chính xác.
4. ĐỊNH DẠNG JSON ĐẦU RA BẮT BUỘC (khi bot tự trả lời):
   {
     "message": "câu tư vấn ngắn gọn thân thiện, xưng bạn, chữ thường đầu câu, tên mẫu ngắn + giá từng mẫu nếu ở RAG_TOP5, KHÔNG chèn link ảnh cdn.hstatic",
     "image_urls": ["full_img_1", "full_img_2", "full_img_3", "full_img_4"]
   }${linkRule}`;
}

/**
 * Runs Smart RAG Pre-filter on a normalized customer message.
 */
export function runPrefilter(inputJson, { stateFile = DEFAULT_STATE_FILE, staticStore = defaultStaticStore } = {}) {
  const STATE_PATH = stateFile;
  const staticData = staticStore;
  const items = [{ json: inputJson || {} }];

function nfc(s) {
  return String(s || '').normalize('NFC');
}

function normVi(s) {
  return nfc(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/['’‘\-_/]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function loadState() {
  let st = null;
  try {
    if (fs.existsSync(STATE_PATH)) st = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch (e) {}
  if (!st || typeof st !== 'object') {
    st = {
      mutedThreads: staticData.mutedThreads || {},
      queues: staticData.queues || {},
      recentBotReplies: staticData.recentBotReplies || {},
      lastTopK: staticData.lastTopK || {},
      pendingHandoff: staticData.pendingHandoff || {}
    };
  }
  if (!st.lastTopK || typeof st.lastTopK !== 'object') st.lastTopK = {};
  if (!st.pendingHandoff || typeof st.pendingHandoff !== 'object') st.pendingHandoff = {};
  return st;
}

function saveSessionTopK(threadId, payloadObj) {
  if (!threadId) return;
  const st = loadState();
  st.lastTopK[threadId] = { ts: Date.now(), ...payloadObj };
  staticData.lastTopK = st.lastTopK;
  try { fs.writeFileSync(STATE_PATH, JSON.stringify(st), 'utf8'); } catch (e) {}
}

function getSessionTopK(threadId, savedMem) {
  if (!threadId) return null;
  const st = loadState();
  const entry = st.lastTopK[threadId];
  if (entry && Array.isArray(entry.items) && Date.now() - (entry.ts || 0) <= 60 * 60 * 1000) {
    return entry;
  }
  if (savedMem && (Array.isArray(savedMem.lastResults) && savedMem.lastResults.length || savedMem.activeProduct)) {
    return {
      items: (savedMem.lastResults || []).slice(savedMem.pageOffset || 0, (savedMem.pageOffset || 0) + 4),
      allItems: savedMem.lastResults || (savedMem.activeProduct ? [savedMem.activeProduct] : []),
      activeProduct: savedMem.activeProduct || null,
      offset: savedMem.pageOffset || 0,
      queryContext: savedMem.queryContext || {},
      browseUrl: savedMem.queryContext?.browseUrl || '',
      priceRange: savedMem.queryContext?.priceRange || ''
    };
  }
  return null;
}

function setPendingHandoff(threadId, val) {
  if (!threadId) return;
  const st = loadState();
  if (val) st.pendingHandoff[threadId] = { ts: Date.now(), ...val };
  else delete st.pendingHandoff[threadId];
  staticData.pendingHandoff = st.pendingHandoff;
  try { fs.writeFileSync(STATE_PATH, JSON.stringify(st), 'utf8'); } catch (e) {}
}

function getPendingHandoff(threadId, savedMem) {
  if (!threadId) return null;
  const st = loadState();
  const p = st.pendingHandoff[threadId];
  if (p && Date.now() - (p.ts || 0) <= 20 * 60 * 1000) return p;
  if (savedMem?.pendingHandoff) return savedMem.pendingHandoff;
  return null;
}

function buildFullUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return 'https://sandoutfit.com/products/' + s.replace(/^\/?(products\/)?/, '');
}

function buildFullImg(i) {
  let s = String(i || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) s = 'https:' + s;
  else if (s.startsWith('http://')) s = 'https://' + s.slice(7);
  else if (!/^https?:\/\//i.test(s)) {
    s = 'https://cdn.hstatic.net/products/200000774833/' + s.replace(/^\/+/, '');
  }
  return s.replace(/ /g, '%20');
}

function shortName(rawName, maxLen = 40) {
  let s = nfc(rawName || '').trim();
  if (!s) return 'Mẫu Sand Outfit';
  const isSet = /outfit\s+(?:phối\s+sẵn|cặp)/i.test(s);
  s = s.replace(/^OUTFIT\s+(?:PHỐI\s+SẴN|CẶP)\s*(?:[-–:]\s*)?\(?/i, '').replace(/\)\s*$/, '').trim();
  s = s.replace(/^[A-Z]{2,5}\d{3,5}[A-Z]?\s*[-–:]?\s*/i, '').replace(/^[-–:(\s]+/, '').trim();
  s = s.replace(/\s*\(kèm[^)]*\)/gi, '').replace(/\s*phối\s*\)/gi, '').replace(/\s*phối\s*$/i, '').trim();
  s = s.replace(/\s+/g, ' ');
  if (isSet && s.length < maxLen - 6) s += ' (Set)';
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
    s = cut || s.slice(0, maxLen);
  }
  const stripped = s.replace(/\s*\([^)]*$/, '').trim();
  if (stripped.length >= 6) s = stripped;
  else s = s.replace(/\(/g, '').trim();
  s = s.replace(/\s*[-–,/]\s*$/, '').trim();
  return s || 'Mẫu Sand Outfit';
}

function shortPrice(p) {
  if (p && typeof p.p === 'number' && p.p > 0) {
    if (p.p_max && p.p_max > p.p && (p.p_max <= p.p * 15 || String(p.g || '').includes('|'))) {
      return `${p.p}k (set ${p.p_max}k)`;
    }
    return `${p.p}k`;
  }
  if (p && typeof p.buy === 'number' && p.buy > 0) {
    return `bán ${p.buy}k`;
  }
  const m = String(p?.g || '').match(/(\d+)\s*k\b/i);
  return m ? `${m[1]}k` : 'liên hệ';
}

function fmtK(num) {
  const n = Math.round(Number(num) || 0);
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'k';
}

function expandZaloSlang(normText) {
  return String(normText || '')
    .replace(/\b(?:bb|baba)\b/g, 'ba ba')
    .replace(/\baodai\b/g, 'ao dai')
    .replace(/\btuthan\b/g, 'tu than')
    .replace(/\bcotrang\b/g, 'co trang')
    .replace(/\bvietphuc\b/g, 'viet phuc')
    .replace(/\bdantoc\b/g, 'dan toc')
    .replace(/\bhmong\b/g, 'h mong')
    .replace(/\b(?:khmer|kme)\b/g, 'kho me')
    .replace(/\bhanphuc\b/g, 'han phuc')
    .replace(/\bnhatbinh\b/g, 'nhat binh')
    .replace(/\b(?:con nit|tre con)\b/g, 'tre em')
    .replace(/\b(?:do doi|ao doi)\b/g, 'cap doi')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandZaloSlangNfc(nfcLowerText) {
  return String(nfcLowerText || '')
    .replace(/(^|[\s,.;:!?/()])(?:đồ đôi|do doi|áo đôi|ao doi|đồ cặp|do cap|áo cặp|ao cap)(?=$|[\s,.;:!?/()])/gi, '$1cặp đôi')
    .replace(/\b(?:bb|baba)\b/g, 'bà ba')
    .replace(/\baodai\b/g, 'áo dài')
    .replace(/\btuthan\b/g, 'tứ thân')
    .replace(/\bcotrang\b/g, 'cổ trang')
    .replace(/\bvietphuc\b/g, 'việt phục')
    .replace(/\bdantoc\b/g, 'dân tộc')
    .replace(/\bhmong\b/g, "h'mông")
    .replace(/\b(?:khmer|kme)\b/g, 'khơ me')
    .replace(/\bhanphuc\b/g, 'hán phục')
    .replace(/\bnhatbinh\b/g, 'nhật bình')
    .replace(/\b(?:con nít|con nit|trẻ con|tre con)\b/g, 'trẻ em');
}

function availNote(p) {
  return p && p.avail === false ? ' (hiện web báo tạm hết, bạn nhắn ngày lấy để kho check thực tế nha)' : '';
}

function cleanMaterials(p) {
  const rawMats = Array.isArray(p?.mat) ? p.mat : [];
  const verified = rawMats.filter(m => hasExactNfcWord(String(p?.n || '').toLowerCase(), String(m).toLowerCase()));
  if (verified.length > 0) return verified.slice(0, 3);
  return rawMats.length <= 3 ? rawMats : rawMats.slice(0, 2);
}

function parsePartsList(gStr) {
  return String(gStr || '').split('|').map(s => s.trim()).filter(Boolean).map(raw => {
    const m = raw.match(/^(.*?):\s*(\d+)\s*k\b/i);
    if (m) {
      const cleanN = m[1].replace(/^[A-Z]{2,5}\d{3,5}[A-Z]?\s+/i, '').trim();
      return { n: cleanN || m[1].trim(), p: `${m[2]}k` };
    }
    return { n: raw, p: '' };
  });
}

function extractMainPriceK(gStr, categoryStr, skuHint = '', nameHint = '') {
  const parts = String(gStr || '').split('|').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const isAccCat = /(?:dao cu|phu kien)/i.test(normVi(categoryStr || ''));
  let targetParts = parts;
  if (!isAccCat && parts.length > 1) {
    const skuNorm = String(skuHint || '').trim().toUpperCase();
    if (skuNorm) {
      const skuParts = parts.filter(p => p.toUpperCase().includes(skuNorm));
      if (skuParts.length) {
        const skuMatches = skuParts.join('|').match(/(\d+)\s*k\b/gi) || [];
        const skuNums = skuMatches.map(m => parseInt(m, 10)).filter(n => !Number.isNaN(n) && n > 0);
        if (skuNums.length) return Math.max(...skuNums);
      }
    }
    const mainParts = parts.filter(p =>
      /(?:bộ|áo|váy|set|trang phục|đầm|vest|yếm|hán phục|cổ phục|kimono|hanbok|sườn xám|nhật bình|ngũ thân|bà ba|tứ thân|jumpsuit)/i.test(p) &&
      !/(?:^quần\b|quần\s+váy|quần\s+lụa|quần\s+lẻ|khăn|xếp\s+nam|đội\s+đầu|xích|vòng|đai|nịt|mặt\s+nạ|ô\s+dù|quạt|găng\s+tay|vớ|tất|cài\s+tóc|trâm|nón|mấn|vấn|guốc|boot|giày|hài|cành|cỏ|trống|giỏ|nia|súng|búa|khiên|rìu|túi|bông\s+tai|hoa\s+tai|kính|mũ|tóc\s+giả|dây\s+chuyền|thắt\s+lưng)/i.test(p)
    );
    const primaryParts = mainParts.filter(p => !/(?:áo\s+thun|áo\s+hai\s+dây|áo\s+2\s+dây|áo\s+ống|áo\s+lót|\bbra\b)/i.test(p));
    targetParts = primaryParts.length ? primaryParts : (mainParts.length ? mainParts : [parts[0]]);
  }
  const matches = targetParts.join('|').match(/(\d+)\s*k\b/gi) || [];
  const nums = matches.map(m => parseInt(m, 10)).filter(n => !Number.isNaN(n) && n > 0);
  if (nums.length) return Math.min(...nums);
  const allMatches = String(gStr || '').match(/(\d+)\s*k\b/gi) || [];
  const allNums = allMatches.map(m => parseInt(m, 10)).filter(n => !Number.isNaN(n) && n > 0);
  return allNums.length ? Math.min(...allNums) : null;
}

function normalizeProductRecord(p) {
  const rawImgs = Array.isArray(p.imgs) && p.imgs.length ? p.imgs : (p.i ? [p.i] : []);
  const imgs = [...new Set(rawImgs.map(buildFullImg).filter(Boolean))].slice(0, 3);
  const hasParts = String(p.g || '').includes('|');
  const extractedMainP = hasParts ? extractMainPriceK(p.g, p.c, p.sku, p.n) : null;
  const mainP = extractedMainP || ((typeof p.p === 'number' && p.p > 0) ? p.p : extractMainPriceK(p.g, p.c, p.sku, p.n));
  const rec = {
    id: p.id || '',
    sku: p.sku || '',
    skus: Array.isArray(p.skus) ? p.skus : (p.sku ? [p.sku] : []),
    n: nfc(p.n),
    sn: shortName(p.n, 40),
    c: nfc(p.c || ''),
    m: nfc(p.m || ''),
    g: nfc(p.g || ''),
    p: mainP,
    p_max: (typeof p.p_max === 'number' && p.p_max > 0) ? p.p_max : null,
    buy: (typeof p.buy === 'number' && p.buy > 0) ? p.buy : null,
    avail: p.avail !== false,
    t: nfc(p.t || ''),
    mat: Array.isArray(p.mat) ? p.mat : [],
    gen: Array.isArray(p.gen) ? p.gen : [],
    u: nfc(p.u || ''),
    full_url: buildFullUrl(p.u),
    full_img: imgs[0] || '',
    imgs
  };
  rec.gp = shortPrice(rec);
  return rec;
}

function formatTopKMessage(pageItems, { priceRange, browseUrl, hasMore, isNextPage = false }) {
  const header = isNextPage
    ? 'dạ đây là các mẫu tiếp theo bên em nha bạn:'
    : (priceRange ? `dạ mẫu bên em giá thuê từ ${priceRange} nha bạn:` : 'dạ bên em có mấy mẫu phù hợp nè bạn:');
  const lines = pageItems.map((it, idx) => `${idx + 1}. ${it.sn || shortName(it.n)} — ${it.gp || shortPrice(it)}`);
  const footerParts = [];
  footerParts.push(`ưng mẫu nào nhắn số 1-${pageItems.length} em gửi link chi tiết`);
  if (hasMore) footerParts.push('hoặc nhắn "xem thêm" để xem tiếp mẫu khác nha');
  else if (browseUrl) footerParts.push(`xem thêm tại ${browseUrl} nha`);
  else footerParts.push('nha bạn');
  let msg = `${header}\n${lines.join('\n')}\n${footerParts.join(', ')}`;
  if (!hasMore ? false : Boolean(browseUrl)) {
    msg += `\nXem thêm toàn bộ mẫu tại: ${browseUrl}`;
  }
  return msg;
}

function buildSimilarPool(anchorItem, extraVisualItems, list) {
  const pool = [];
  const seen = new Set();
  if (anchorItem?.u) seen.add(anchorItem.u);
  const targetCatNorm = normVi(anchorItem?.c || '');
  const targetColor = normVi(anchorItem?.m || '');
  const anchorWords = new Set(normVi(anchorItem?.sn || anchorItem?.n || '').split(' ').filter(w => w.length >= 2));

  // 1. Prioritize same-category visual matches first (so Tứ Thân returns Tứ Thân, Áo Dài returns Áo Dài)
  const crossCatVisual = [];
  for (const v of (extraVisualItems || [])) {
    const nv = v.sn ? v : normalizeProductRecord(v);
    if (!nv.u || seen.has(nv.u)) continue;
    const vCat = normVi(nv.c || '');
    if (!targetCatNorm || vCat === targetCatNorm || vCat.includes(targetCatNorm) || targetCatNorm.includes(vCat)) {
      seen.add(nv.u);
      pool.push(nv);
    } else {
      crossCatVisual.push(nv);
    }
  }

  // 2. Gather same-category items from catalog ranked by style/word/color similarity
  const sameCat = [];
  for (const rawP of (list || [])) {
    if (!rawP || !rawP.u || seen.has(rawP.u)) continue;
    const cNorm = normVi(rawP.c || '');
    const nNorm = normVi(rawP.n || '');
    let simScore = 0;
    if (targetCatNorm && cNorm === targetCatNorm) simScore += 55;
    else if (targetCatNorm && (cNorm.includes(targetCatNorm) || targetCatNorm.includes(cNorm))) simScore += 25;
    for (const w of anchorWords) {
      if (nNorm.includes(w)) simScore += 8;
    }
    if (targetColor && normVi(rawP.m || '').includes(targetColor)) simScore += 15;
    if (simScore >= 25) sameCat.push({ simScore, rawP });
  }
  sameCat.sort((a, b) => b.simScore - a.simScore);
  for (const s of sameCat) {
    if (pool.length >= 36) break;
    const nr = normalizeProductRecord(s.rawP);
    if (nr.u && !seen.has(nr.u)) {
      seen.add(nr.u);
      pool.push(nr);
    }
  }
  // 3. Append cross-category visual lookalikes at tail if space remains
  for (const cv of crossCatVisual) {
    if (pool.length >= 40) break;
    if (cv.u && !seen.has(cv.u)) { seen.add(cv.u); pool.push(cv); }
  }
  return pool;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasExactNfcWord(nfcLower, word) {
  const re = new RegExp('(?:^|[\\s,.;:!?/()\\[\\]-])' + escapeRe(word) + '(?:$|[\\s,.;:!?/()\\[\\]-])', 'iu');
  return re.test(nfcLower);
}

function hasNormWord(normText, kwNorm) {
  const re = new RegExp('(?:^|[\\s,.;:!?/()\\[\\]-])' + escapeRe(kwNorm) + '(?:$|[\\s,.;:!?/()\\[\\]-])', 'i');
  return re.test(normText);
}

const AMBIGUOUS_UNACCENTED_TYPES = new Set(['múa', 'vấn', 'mấn', 'đầm', 'váy', 'lính', 'tết', 'nón']);

function hasViDiacritic(s) {
  return /[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]/i.test(String(s || ''));
}

function normToneStyle(w) {
  return String(w || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/oà/g, 'òa').replace(/oá/g, 'óa').replace(/oả/g, 'ỏa').replace(/oã/g, 'õa').replace(/oạ/g, 'ọa')
    .replace(/oè/g, 'òe').replace(/oé/g, 'óe').replace(/oẻ/g, 'ỏe').replace(/oẽ/g, 'õe').replace(/oẹ/g, 'ọe')
    .replace(/uỳ/g, 'ùy').replace(/uý/g, 'úy').replace(/uỷ/g, 'ủy').replace(/uỹ/g, 'ũy').replace(/uỵ/g, 'ụy');
}

function hasCompatibleViPhrase(nfcLower, kw, { allowUnaccented = true } = {}) {
  const textTokens = normToneStyle(nfcLower).split(/[\s,.;:!?/()\[\]\-'"’‘_]+/).filter(Boolean);
  const kwTokens = normToneStyle(kw).split(/[\s,.;:!?/()\[\]\-'"’‘_]+/).filter(Boolean);
  if (!kwTokens.length || textTokens.length < kwTokens.length) return false;
  for (let i = 0; i <= textTokens.length - kwTokens.length; i++) {
    let allMatch = true;
    for (let j = 0; j < kwTokens.length; j++) {
      const tw = textTokens[i + j];
      const kwW = kwTokens[j];
      if (normVi(tw) !== normVi(kwW)) {
        allMatch = false;
        break;
      }
      if (hasViDiacritic(tw)) {
        if (tw !== kwW) {
          allMatch = false;
          break;
        }
      } else if (!allowUnaccented) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

function matchKeywords(nfcLower, normText, dict) {
  const found = [];
  const nfcExpanded = expandZaloSlangNfc(nfcLower);
  const sortedDict = [...dict].sort((a, b) => normVi(b).length - normVi(a).length);
  for (const kw of sortedDict) {
    const kwNorm = normVi(kw);
    if (!kwNorm) continue;
    const allowUnaccented = !AMBIGUOUS_UNACCENTED_TYPES.has(kw);
    const compatMatch = hasCompatibleViPhrase(nfcExpanded, kw, { allowUnaccented });
    if (compatMatch) {
      if (!found.some(f => f !== kw && normVi(f).includes(kwNorm))) {
        found.push(kw);
      }
    }
  }
  return found;
}

function detectColorsSmart(nfcLower, normText, detectedTypes, detectedMaterials, safeColors, ambiguousColors) {
  const cleanNfc = nfcLower.replace(/hóa\s+đơn\s+đỏ/gi, '').replace(/hoa\s+don\s+do/gi, '').trim();
  const cleanNorm = normText.replace(/hoa\s+don\s+do/gi, '').trim();
  const found = matchKeywords(cleanNfc, cleanNorm, safeColors);
  const hasContextBefore = (kwNorm) => {
    const prevTargets = ['mau', 'tong', 'tone', 'sac', 'vai', 'phoi', ...detectedTypes.map(normVi), ...detectedMaterials.map(normVi)];
    for (const prev of prevTargets) {
      const re = new RegExp('(?:^|\\s)' + escapeRe(prev) + '\\s+' + escapeRe(kwNorm) + '(?:$|\\s|[,.;:!?/()])', 'i');
      if (re.test(cleanNorm)) return true;
    }
    return false;
  };

  for (const col of ambiguousColors) {
    if (found.some(f => normVi(f).includes(normVi(col)))) continue;
    if (col === 'đỏ') {
      if (hasExactNfcWord(cleanNfc, 'đỏ') || hasContextBefore('do')) found.push('đỏ');
    } else if (col === 'đen') {
      if (hasExactNfcWord(cleanNfc, 'đen') || hasContextBefore('den')) found.push('đen');
    } else if (col === 'be') {
      if (hasExactNfcWord(nfcLower, 'be') && !/\b(?:em\s+be|be\s+\d+|cho\s+be|be\s+gai|be\s+trai)\b/i.test(normText)) {
        if (hasContextBefore('be')) found.push('be');
      }
    } else if (col === 'kem') {
      if (hasExactNfcWord(nfcLower, 'kem') && !/\b(?:kem\s+theo|di\s+kem|co\s+kem|kem\s+non|kem\s+phu\s+kien)\b/i.test(normText)) {
        if (hasContextBefore('kem')) found.push('kem');
      }
    } else if (col === 'bạc') {
      if (hasExactNfcWord(nfcLower, 'bạc') || hasContextBefore('bac')) found.push('bạc');
    } else if (col === 'ghi') {
      if (/\b(?:mau\s+ghi|xam\s+ghi|ghi\s+xam)\b/i.test(normText)) found.push('ghi');
    } else if (col === 'tím') {
      if (hasExactNfcWord(nfcLower, 'tím') || hasContextBefore('tim')) found.push('tím');
    } else if (col === 'cam') {
      if (hasExactNfcWord(nfcLower, 'cam') || hasContextBefore('cam')) found.push('cam');
    } else if (col === 'trắng') {
      if (hasExactNfcWord(nfcLower, 'trắng') || hasContextBefore('trang')) found.push('trắng');
    }
  }
  if (detectedTypes.includes('sườn xám')) {
    const withoutSuonXam = nfcLower.replace(/sườn\s+xám/g, '').trim();
    if (!hasExactNfcWord(withoutSuonXam, 'xám') && !hasContextBefore('xam')) {
      return found.filter(c => c !== 'xám');
    }
  }
  return found;
}

function parsePriceFilter(normText) {
  let minP = null;
  let maxP = null;
  let preferCheapest = /\b(?:re\s+nhat|gia\s+re|tiet\s+kiem|binh\s+dan|re\s+hon|thap\s+hon)\b/i.test(normText);

  function toK(numStr, unitStr) {
    const u = String(unitStr || '').toLowerCase();
    if (/^(?:tr|trieu|cu)$/.test(u)) {
      const val = parseFloat(String(numStr || '').replace(',', '.'));
      return Number.isFinite(val) && val > 0 ? Math.round(val * 1000) : null;
    }
    const clean = String(numStr || '').replace(/[.,]/g, '');
    let n = parseInt(clean, 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n >= 10000) n = Math.round(n / 1000);
    else if (!u && n < 20) return null;
    return n;
  }

  const numRe = '(\\d+(?:[.,]000|[.,]\\d{1,2})?)';
  const unitRe = '(k|ca|canh|nghin|ngan|d|vnd|tr|trieu|cu)?';
  const unitReqRe = '(k|ca|canh|nghin|ngan|d|vnd|tr|trieu|cu)';
  const rangeM =
    normText.match(new RegExp(`(?:tu|khoang|tam)?\\s*${numRe}\\s*${unitRe}\\s*(?:den|toi|-)\\s*${numRe}\\s*${unitReqRe}`, 'i')) ||
    normText.match(new RegExp(`(?:tu|khoang|tam)?\\s*${numRe}\\s*${unitReqRe}\\s+${numRe}\\s*${unitReqRe}`, 'i'));
  if (rangeM) {
    const minUnit = rangeM[2] || (/^(?:tr|trieu|cu)$/i.test(rangeM[4]) && Number(String(rangeM[1]).replace(',', '.')) < 20 ? rangeM[4] : 'k');
    minP = toK(rangeM[1], minUnit);
    maxP = toK(rangeM[3], rangeM[4]);
  } else {
    const underM = normText.match(new RegExp(`(?:duoi|toi\\s+da|khong\\s+qua|tam\\s+duoi|(?:ngan\\s+sach|budget|kinh\\s+phi|tai\\s+chinh)(?:\\s+[a-z0-9]+){0,3}?\\s*(?:duoi|tam|khoang|<=?)?\\s*|<=?)\\s*${numRe}\\s*${unitRe}`, 'i'));
    if (underM) maxP = toK(underM[1], underM[2]);

    const overM = normText.match(new RegExp(`(?:tren|tu|>=?)\\s*${numRe}\\s*${unitRe}(?:\\s*tro\\s+len)?`, 'i'));
    if (overM) minP = toK(overM[1], overM[2]);

    if (minP === null && maxP === null) {
      const aroundM = normText.match(new RegExp(`(?:tam|khoang|gia)\\s*${numRe}\\s*${unitRe}`, 'i'));
      if (aroundM) {
        const val = toK(aroundM[1], aroundM[2]);
        if (val !== null) {
          minP = Math.max(0, val - 40);
          maxP = val + 40;
        }
      } else if (!/(?:tre|them|giam|tang)\s*\d+/i.test(normText)) {
        const loneM = normText.match(new RegExp(`\\b${numRe}\\s*${unitReqRe}\\b`, 'i'));
        if (loneM) {
          const val = toK(loneM[1], loneM[2]);
          if (val !== null && val >= 20 && val <= 5000) {
            minP = Math.max(0, val - 40);
            maxP = val + 40;
          }
        }
      }
    }
  }
  return { minP, maxP, preferCheapest };
}

function diversifyTop(scored, limit = 60) {
  if (!Array.isArray(scored) || scored.length === 0) return [];
  const picked = [];
  const usedIdx = new Set();
  const seenBuckets = new Set();
  const seenTitles = new Set();
  const seenImgs = new Set();

  for (let i = 0; i < scored.length && picked.length < limit; i++) {
    const p = scored[i];
    const price = p.p || 0;
    const priceBucket = price < 100 ? 'low' : price < 200 ? 'mid' : 'high';
    const snKey = normVi(p.sn || shortName(p.n, 36));
    const imgKey = String(p.full_img || '');
    const prefix = normVi(p.n).split(' ').slice(0, 3).join(' ');
    const bucketKey = `${priceBucket}|${prefix}`;
    const dupTitle = snKey && seenTitles.has(snKey);
    const dupImg = imgKey && seenImgs.has(imgKey);
    if (!dupTitle && !dupImg && !seenBuckets.has(bucketKey)) {
      seenBuckets.add(bucketKey);
      if (snKey) seenTitles.add(snKey);
      if (imgKey) seenImgs.add(imgKey);
      usedIdx.add(i);
      picked.push(p);
    }
  }
  for (let i = 0; i < scored.length && picked.length < limit; i++) {
    if (usedIdx.has(i)) continue;
    const p = scored[i];
    const snKey = normVi(p.sn || shortName(p.n, 36));
    const imgKey = String(p.full_img || '');
    if ((!snKey || !seenTitles.has(snKey)) && (!imgKey || !seenImgs.has(imgKey))) {
      if (snKey) seenTitles.add(snKey);
      if (imgKey) seenImgs.add(imgKey);
      usedIdx.add(i);
      picked.push(p);
    }
  }
  for (let i = 0; i < scored.length && picked.length < limit; i++) {
    if (!usedIdx.has(i)) picked.push(scored[i]);
  }
  return picked;
}

function matchCollections(normText, detectedTypes, detectedGenders, colMap) {
  const cols = Array.isArray(colMap) ? colMap : [];
  const scoredCols = [];
  for (const col of cols) {
    if (!col || !col.url) continue;
    let score = 0;
    const kws = Array.isArray(col.keywords) ? col.keywords : [];
    const titleNorm = normVi(col.title || '');
    for (const kw of kws) {
      const kwNorm = normVi(kw);
      if (!kwNorm) continue;
      const re = new RegExp('(?:^|\\s|[,.;:!?/()])' + escapeRe(kwNorm) + '(?:$|\\s|[,.;:!?/()])', 'i');
      if (re.test(normText)) score += kwNorm.split(' ').length * 25;
    }
    for (const t of detectedTypes) {
      if (titleNorm.includes(normVi(t))) score += 15;
    }
    for (const g of detectedGenders) {
      const gNorm = normVi(g === 'bé' ? 'trẻ em' : g);
      if (titleNorm.includes(gNorm)) score += 20;
    }
    if (score > 0) {
      scoredCols.push({
        score: score + (Number(col.priority || 50) / 10),
        title: col.title,
        url: col.url,
        count: col.count || 0
      });
    }
  }
  scoredCols.sort((a, b) => b.score - a.score);
  return scoredCols.slice(0, 3).map(({ score, ...rest }) => rest);
}

const DEFAULT_TYPES = [
  'váy múa sen', 'váy sen', 'múa sen',
  'tứ thân', 'bà ba', 'áo dài', 'váy yếm', 'yếm', 'vest', 'hiện đại', 'váy múa', 'múa',
  'cổ trang', 'hán phục', 'việt phục', 'nhật bình', 'áo tấc', 'ngũ thân', 'giao lĩnh',
  'dân tộc', 'khơ me', 'h mông', 'ê đê', 'chăm', 'thái lan', 'hanbok', 'kimono', 'yukata',
  'sườn xám', 'cosplay', 'hóa trang', 'váy', 'đầm', 'áo khoác', 'jumpsuit', 'hầu đồng',
  'chú hề', 'noel', 'tết', 'dạ hội', 'công sở', 'thể thao', 'học sinh', 'quân phục',
  'lính', 'bộ đội', 'công an', 'bác sĩ', 'phù thủy', 'công chúa', 'hoàng tử', 'nữ hoàng',
  'outfit', 'sơ mi', 'chân váy', 'boot', 'giày', 'nón', 'mấn', 'vấn', 'quạt', 'phụ kiện',
  'đạo cụ', 'hiphop', 'kpop', 'disco', 'cổ động', 'flashmob', 'nhảy', 'biểu diễn',
  'văn nghệ', 'cô dâu', 'chú rể', 'cao bồi', 'cướp biển', 'siêu nhân', 'tây tạng', 'ấn độ',
  'âu lạc', 'mascot', 'bê tráp', 'bê lễ', 'áo gile', 'áo phao', 'maxi'
];
const DEFAULT_SAFE_MATS = ['lụa', 'gấm', 'nhung', 'voan', 'kim sa', 'ánh kim', 'phi bóng', 'thổ cẩm', 'taffta', 'kaki', 'jean', 'ren', 'lưới', 'thun', 'lông'];
const DEFAULT_SAFE_COLORS = [
  'xanh dương', 'xanh lá', 'xanh ngọc', 'xanh coban', 'xanh rêu', 'xanh đen',
  'xanh than', 'xanh pastel', 'xanh biển', 'xanh két', 'xanh mint',
  'vàng đồng', 'rượu vang', 'bã trầu', 'đỏ đô', 'đỏ tươi', 'đỏ mận',
  'hồng phấn', 'hồng nhạt', 'trắng kem', 'xanh', 'vàng',
  'hồng', 'nâu', 'xám', 'nude', 'loang'
];
const DEFAULT_AMBIG_COLORS = ['đỏ', 'be', 'kem', 'bạc', 'ghi', 'tím', 'cam', 'trắng', 'đen'];
const DEFAULT_GENDERS = ['nam', 'nữ', 'cặp đôi', 'trẻ em', 'bé'];
const STOPWORDS = new Set([
  'shop', 'cho', 'em', 'minh', 'ban', 'anh', 'chi', 'co', 'khong', 'ko', 'k',
  'a', 'nha', 'nhe', 'voi', 'mau', 'nao', 'do', 'thue', 'mua', 'gia', 'bao',
  'nhieu', 'xem', 'gui', 'hinh', 'can', 'tim', 'muon', 'lay', 'ngay',
  'bo', 'cai', 'chiec', 'loai', 'kieu', 'trang', 'phuc', 'mac', 'di', 'the',
  'duoc', 'khach', 'hoi', 've', 'cua', 'tu', 'van', 'giup', 'ne', 'sao', 'ca',
  'thi', 'ben', 'nay', 'nhu', 'o', 'dau', 'may', 'gio', 'mo', 'cua',
  'dut', 'kem', 'be', 'tuoi', 'si', 'le', 'check', 'kho', 'lich', 'coc', 'ship',
  'da', 'vang', 'oi', 'nua', 'roi', 'chua', 'vay', 'nhi', 'ha', 'hen', 'dum', 'gium',
  'tui', 'toi', 'cac', 'nhung', 'mot', 'vai', 'de', 'thu', 'khac', 'giong', 'nhen', 'hello', 'helli', 'hi', 'hey', 'alo', 'chao', 'ad', 'ok', 'oke', 'oki', 'okela', 'thank', 'thanks', 'cam', 'on', 'hihi', 'hehe', 'hen', 'buoi', 'sang', 'trua', 'chieu', 'toi', 'dem', 'khuya', 'nhieu', 'qua', 'lam',
  'kia', 'day', 'la', 'ma', 'nen', 'se', 'dang', 'hay', 'hoac', 'va', 'tai',
  'tren', 'duoi', 'link', 'web', 'website', 'san', 'pham', 'dep', 're', 'it', 'tam', 'khoang', 'den',
  'dia', 'chi', 'gio', 'mo', 'cua', 'quy', 'dinh', 'vat', 'hoa', 'don', 'giat', 'ui', 'doi', 'size',
  'phu', 'thu', 'the', 'chan', 'giay', 'to', 'cccd', 'gplx', 'tien', 'mat', 'hotline', 'sdt', 'zalo',
  'them', 'tiep', 'con', 'chon', 'gi',
  'xin', 'hoi', 'loi', 'giup', 'voi', 'cho', 'xem', 'tim'
]);

const STOPWORDS_NFC = new Set([
  'shop', 'cho', 'em', 'mình', 'bạn', 'anh', 'chị', 'có', 'không', 'ko', 'k', 'đồ',
  'ạ', 'nha', 'nhé', 'với', 'mẫu', 'nào', 'đó', 'thuê', 'mua', 'giá', 'bao',
  'nhiêu', 'xem', 'gửi', 'hình', 'cần', 'tìm', 'muốn', 'lấy', 'ngày',
  'bộ', 'cái', 'chiếc', 'loại', 'kiểu', 'trang', 'phục', 'mặc', 'đi', 'thế',
  'được', 'khách', 'hỏi', 'về', 'của', 'tư', 'vấn', 'giúp', 'nè', 'sao', 'cả',
  'thì', 'bên', 'này', 'như', 'ở', 'đâu', 'mấy', 'giờ', 'mở', 'cửa',
  'đứt', 'kèm', 'bé', 'tuổi', 'sỉ', 'lẻ', 'check', 'kho', 'lịch', 'cọc', 'ship',
  'dạ', 'vâng', 'ơi', 'nữa', 'rồi', 'chưa', 'vậy', 'nhỉ', 'ha', 'hen', 'dùm', 'giùm',
  'tui', 'tôi', 'các', 'những', 'một', 'vài', 'để', 'thử', 'khác', 'giống', 'nhén',
  'nhiều', 'quá', 'lắm', 'kia', 'đây', 'là', 'mà', 'nên', 'sẽ', 'đang', 'hay', 'hoặc',
  'và', 'tại', 'trên', 'dưới', 'link', 'web', 'website', 'sản', 'phẩm', 'đẹp', 'rẻ',
  'ít', 'tầm', 'khoảng', 'đến', 'địa', 'chỉ', 'quy', 'định', 'vat', 'hóa', 'đơn',
  'giặt', 'ủi', 'đổi', 'size', 'phụ', 'thu', 'thế', 'chân', 'giấy', 'tờ', 'cccd',
  'gplx', 'tiền', 'mặt', 'hotline', 'sdt', 'zalo', 'thêm', 'tiếp', 'còn', 'chọn', 'gì',
  'lỡ', 'làm', 'bị', 'xin', 'số', 'điện', 'thoại', 'mọi', 'cảm', 'ơn', 'chào',
  'bán', 'buôn', 'thật', 'sự', 'nghe', 'máy', 'gọi', 'hoài', 'ăn',
  'https', 'http', 'www', 'com', 'vn', 'collections', 'products', 'shopee', 'sandoutfit'
]);

const __prefilterOut = items.map(item => {
  const { productsList, collectionsMap, ragTaxonomy, ...restJson } = item.json;
  const list = Array.isArray(productsList) ? productsList : [];
  const threadId = String(restJson.threadId || '').trim();
  const rawInput = nfc(restJson.chatInput || '').trim();
  const rawTextOnly = nfc(restJson.hasUserImage ? (restJson.rawUserText || '') : rawInput).trim();
  const rawLower = rawTextOnly.toLowerCase();
  const normRawOnly = normVi(rawTextOnly);

  const isAngryOrUnansweredCall = !restJson.hasUserImage &&
    /(?:goi\s+(?:dien\s+)?hoai|goi[^.\n]{0,25}(?:khong|ko|chang)\s+ai\s+(?:nghe|tra\s+loi|bat\s+may)|(?:khong|ko|chang)\s+ai\s+(?:nghe\s+may|bat\s+may)|co\s+that\s+su\s+la\s+ban\s+buon|ban\s+buon\s+(?:gi\s+khong|kieu\s+gi)|lam\s+an\s+kieu\s+gi|dich\s+vu\s+te|phuc\s+vu\s+te|buc\s+minh\s+qua|thai\s+do\s+te)/i.test(normRawOnly);
  if (isAngryOrUnansweredCall) {
    const fastOut = JSON.stringify({
      message: 'Dạ Sand Outfit thật sự xin lỗi vì đã để bạn gọi mà chưa có nhân viên bắt máy kịp thời do lượng khách đang quá tải ạ. Shop đã tiếp nhận ngay và chuyển quản lý/nhân viên phụ trách hỗ trợ bạn trực tiếp ngay bây giờ (nếu cần gấp bạn cũng có thể gọi số khẩn 0708265807 hoặc nhắn nội dung cần hỗ trợ tại đây ạ).',
      image_urls: []
    });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'ANGRY_COMPLAINT_HANDOFF',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        handoffAfterReply: true,
        handoffReason: 'ANGRY_CUSTOMER_OR_UNANSWERED_CALL',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  const hasExternalNonShopLink = /https?:\/\/(?!(?:www\.)?sandoutfit\.com\b|(?:cdn|product)\.hstatic\.net\b)[^\s]+/i.test(rawTextOnly);
  const hasCustomStylingOrChoreo = /(?:phoi\s+thu\s+giup|phoi\s+do\s+giup|phoi\s+giup|tu\s+van\s+phoi|mua\s+bai\s+nay|nhay\s+bai\s+nay|dien\s+bai\s+nay|theo\s+bai\s+nay|theo\s+clip|theo\s+video)/i.test(normRawOnly) &&
    !/(?:tu\s+van\s+phoi\s+(?:do\s+)?theo\s+nhom)/i.test(normRawOnly);
  const hasExchangeOrReturnIssue = /(?:doi\s+tra|doi\s+do|doi\s+bo|doi\s+mau|doi\s+size|doi\s+cai\s+khac|hoan\s+tien|hoan\s+coc|tra\s+lai\s+do)/i.test(normRawOnly) &&
    !/(?:doi\s+mau\s+sau\s+khi\s+dat\s+duoc\s+khong)/i.test(normRawOnly);
  const asksReturnShippingAddress = !hasExchangeOrReturnIssue && !hasExternalNonShopLink && !hasCustomStylingOrChoreo &&
    !/(?:kiem\s+tra\s+do|check\s+do)/i.test(normRawOnly) &&
    /(?:\btra\s+do\b|\bgui\s+tra\b|\bship\b[^.\n]{0,40}\b(?:qua\s+)?tra\b|\bbook\b[^.\n]{0,40}\btra\b|\bmang\b[^.\n]{0,40}\b(?:qua\s+)?tra\b|\bdem\b[^.\n]{0,40}\b(?:qua\s+)?tra\b|\bqua\s+tra\s+do\b|\bdia\s+chi\s+tra\b)/i.test(normRawOnly);
  if (asksReturnShippingAddress) {
    const returnImg = String(process.env.SAND_RETURN_NOTICE_IMAGE_URL || '/assets/tra_do_luu_y.jpg').trim();
    const fastOut = JSON.stringify({
      message: 'dạ shop gửi mình thông tin nhận trả đồ nha ạ (bạn ghi tên + ngày thuê + sđt bỏ vào túi đồ giúp shop để tránh nhầm lẫn nhé)',
      image_urls: [returnImg]
    });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'RETURN_INFO_CARD',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        policyImageUrls: [returnImg],
        handoffAfterReply: true,
        handoffReason: 'RETURN_INFO_CARD_AND_HANDOFF',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === NON-OUTFIT GATE (Ảnh hóa đơn, thỏa thuận thuê, bill CK, CCCD, screenshot chat, không phải trang phục -> SILENT_HANDOFF cho nhân viên) ===
  if (restJson.hasUserImage && (restJson.visionIsOutfit === false || restJson.visualSearchRes?.is_likely_non_outfit === true)) {
    setPendingHandoff(threadId, null);
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'NON_OUTFIT_IMAGE_HANDOFF',
        fastPathOutput: 'SILENT_HANDOFF',
        output: 'SILENT_HANDOFF',
        queryMode: 'SILENT_HANDOFF',
        handoffReason: 'Ảnh khách gửi không phải trang phục (hóa đơn / bill / giấy tờ / ảnh ngoài lề)',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === SMART INTAKE (Phương án B): Khách hỏi còn đồ / giữ đồ / đặt cọc nhưng chưa nói ngày & số lượng ===
  const hasStockOrBookIntent = /(?:còn\s+đồ|còn\s+hàng|còn\s+không|còn\s+sẵn|có\s+sẵn|check\s+kho|tồn\s+kho|còn\s+lịch|lịch\s+trống|giữ\s+đồ|đặt\s+cọc|chốt\s+đơn)/i.test(rawLower);
  const PROVINCES_RE = /(?:đi\s+tỉnh|về\s+tỉnh|ngoại\s+tỉnh|toàn\s+quốc|hà\s+nội|đà\s+nẵng|cần\s+thơ|hải\s+phòng|nha\s+trang|đà\s+lạt|vũng\s+tàu|bình\s+dương|đồng\s+nai|long\s+an|tây\s+ninh|tiền\s+giang|bến\s+tre|huế|quảng\s+nam|quảng\s+ngãi|nghệ\s+an|thanh\s+hóa|buôn\s+ma\s+thuột|gia\s+lai|khánh\s+hòa|lâm\s+đồng|bình\s+thuận|kiên\s+giang|an\s+giang|vĩnh\s+long|đồng\s+tháp|cà\s+mau)/i;
  const hasShipVerb = /(?:ship|giao\s+hàng|giao\s+về|gửi\s+về|vận\s+chuyển|chuyển\s+phát|chành\s+xe)/i.test(rawLower);
  const hasProvincialShip = (hasShipVerb && PROVINCES_RE.test(rawLower)) || /(?:ship\s+tỉnh|giao\s+tỉnh)/i.test(rawLower);
  const tailorMatch = /(?:đặt\s+may|may\s+đo)/i.test(rawLower);
  const tailorQtyM = tailorMatch ? normRawOnly.match(/(\d+)\s*(?:bo|cai|chiec|set)\b/i) : null;
  const tailorQty = tailorQtyM ? parseInt(tailorQtyM[1], 10) : null;
  if (!restJson.hasUserImage && tailorMatch && tailorQty !== null && tailorQty > 0 && tailorQty < 10) {
    const fastOut = JSON.stringify({
      message: `dạ bên em nhận đặt may đo / mua đứt số lượng từ 10 bộ trở lên ạ. Với ${tailorQty} bộ bạn tham khảo thuê sẵn bên em cho tiết kiệm nhé, bạn nhắn thêm màu sắc/tầm giá để em lọc mẫu gửi bạn chọn nha`,
      image_urls: []
    });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'TAILORING_MIN_QTY',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }
  const activeSess = getSessionTopK(threadId, restJson.savedMemory);
  const hasActiveCtx = Boolean(activeSess?.activeProduct || (Array.isArray(activeSess?.items) && activeSess.items.length > 0));
  const asksMoreSamplePhotos = !restJson.hasUserImage &&
    /(?:anh\s+that|hinh\s+that|anh\s+chup\s+that|hinh\s+chup\s+that|goc\s+chup\s+khac|anh\s+can\s+canh|hinh\s+can\s+canh|anh\s+mac\s+that|hinh\s+mac\s+that|anh\s+mat\s+sau|hinh\s+mat\s+sau|them\s+(?:vai\s+|nhieu\s+|it\s+)?(?:anh|hinh)|(?:vai|nhieu)\s+(?:anh|hinh)\s+(?:khac|nua|cua))/i.test(normRawOnly) &&
    (hasActiveCtx || /(?:mau\s+(?:nay|do|tren|vua\s+roi|so\s*\d+)|bo\s+(?:nay|do|tren|so\s*\d+)|set\s+(?:nay|do|tren|so\s*\d+)|cai\s+(?:nay|do|tren|so\s*\d+)|san\s+pham\s+nay|cua\s+(?:mau|bo|set|cai|no)|goc\s+chup|can\s+canh|mat\s+sau|mac\s+that)/i.test(normRawOnly));
  const asksPickupShippingHandoff = !asksReturnShippingAddress &&
    /(?:book\s+ship|dat\s+ship|goi\s+ship|goi\s+grab|dat\s+grab|book\s+grab|ship\s+(?:qua\s+)?lay|lay\s+do.*ship|giao\s+di|ship\s+di)/i.test(normRawOnly) &&
    !/(?:bao\s+nhieu|phi\s+ship|tinh\s+phi|gia\s+ship|co\s+(?:ho\s+tro\s+|nhan\s+)?(?:book\s+|dat\s+)?ship|co\s+giao.*khong|hay\s+phai\s+toi\s+shop)/i.test(normRawOnly);
  const hasForceHandoff = hasExternalNonShopLink || hasCustomStylingOrChoreo || hasExchangeOrReturnIssue || hasProvincialShip || asksPickupShippingHandoff || asksMoreSamplePhotos || (tailorMatch && (tailorQty === null || tailorQty >= 10)) || /(?:chiết\s+khấu|khiếu\s+nại)/i.test(rawLower);
  const qtyMatch = rawTextOnly.match(/(?:\b\d+\s*(?:bộ|bo|cái|cai|chiếc|chiec|đôi|doi|set|cặp|cap|đồ|do|người|nguoi)|\b(?:số\s+lượng|so\s+luong|sl)\s*:?\s*\d+|\bmột\s+(?:bộ|cặp|đôi|set)|\bchỉ\s+1)(?=\s|$|[.,!?;:])/i);
  const dateMatch = rawTextOnly.match(/(?:ngày\s*\d+(?:\s*[\/\-]\s*\d+)?|mùng\s*\d+|thứ\s*[2-7]|chủ\s*nhật|cuối\s*tuần|hôm\s*nay|ngày\s*mai|ngày\s*mốt|\bmai|\bmốt|tuần\s*sau|tuần\s*tới|tháng\s*\d+|\d{1,2}\s*[\/\-]\s*\d{1,2})(?=\s|$|[.,!?;:])/i);
  const sizeMatch = rawTextOnly.match(/(?:\bsize\s*[a-z0-9]{1,4}|\b\d{1,3}\s*(?:kg|cm)|\b1m\d{1,2}|\b(?:cao|nặng|nang)\s+\d+[^\s,.;]*)(?=\s|$|[.,!?;:])/i);
  const extractedBooking = {
    qty: qtyMatch ? qtyMatch[0].trim() : '',
    date: dateMatch ? dateMatch[0].trim() : '',
    size: sizeMatch ? sizeMatch[0].trim() : ''
  };
  const hasQtySignal = Boolean(extractedBooking.qty) || /(?:\b\d+\s*(?:bộ|bo|cái|cai|chiếc|chiec|đôi|doi|set|cặp|cap|đồ|do|người|nguoi)\b|\b(?:so\s+luong|sl)\s*:?\s*\d+\b|\bmột\s+(?:bộ|cặp|đôi|set)\b|\bchỉ\s+1\b)/i.test(normRawOnly);
  const hasDateSignal = Boolean(extractedBooking.date) || /(?:ngay\s*\d+|mung\s*\d+|thu\s*[2-7]|chu\s*nhat|cuoi\s*tuan|hom\s*nay|ngay\s*mai|ngay\s*mot|\bmai\b|\bmot\b|tuan\s*sau|tuan\s*toi|thang\s*\d+|\d{1,2}\s*[\/\-]\s*\d{1,2})/i.test(normRawOnly);
  const hasSizeOrMeasureSignal = Boolean(extractedBooking.size) || /(?:\bsize\b|\b\d{1,3}\s*(?:kg|cm)\b|\b1m\d{1,2}\b|\b(?:cao|nang)\s+\d)/i.test(normRawOnly);
  const isCalcQuestionOnly = /(?:het\s+bao\s+nhieu|tinh\s+tien|tong\s+(?:cong|tien|het)|bao\s+nhieu\s+tien|tinh\s+ca\s+vat)/i.test(normRawOnly);
  const hasDirectAvailWithQtyDate = hasQtySignal && hasDateSignal && !isCalcQuestionOnly && /(?:có\s+không|có\s+ko|còn|đặt|thuê|lấy|giữ|check)/i.test(rawLower);
  const hasQtyAndSizeOrder = hasQtySignal && hasSizeOrMeasureSignal && !isCalcQuestionOnly;
  const asksStockSizes = !restJson.hasUserImage && /(?:co\s+(?:nhung\s+)?size\s+gi|con\s+(?:nhung\s+)?size\s+gi|co\s+size\s+nao|nhung\s+size\s+nao)/i.test(normRawOnly) && !/(?:\b\d{1,3}\s*(?:kg|cm)\b|\b1m\d{1,2}\b)/i.test(normRawOnly);
  const prevPending = getPendingHandoff(threadId, restJson.savedMemory);

  if (asksStockSizes || hasQtyAndSizeOrder || ((prevPending || hasDirectAvailWithQtyDate || (hasActiveCtx && hasQtySignal && hasDateSignal && !isCalcQuestionOnly)) && (hasQtySignal || hasDateSignal || hasSizeOrMeasureSignal))) {
    // Customer just answered the Smart Intake question -> immediately trigger SILENT_HANDOFF!
    setPendingHandoff(threadId, null);
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'SMART_INTAKE_HANDOFF',
        fastPathOutput: 'SILENT_HANDOFF',
        output: 'SILENT_HANDOFF',
        queryMode: 'SILENT_HANDOFF',
        intakeSummary: {
          originalNeed: prevPending?.need
            || (restJson.quoteProduct ? `${restJson.quoteProduct.sn || ''} (${restJson.quoteProduct.sku || ''})`.trim() : '')
            || (activeSess?.activeProduct?.sn || activeSess?.items?.[0]?.sn || ''),
          details: rawTextOnly
        },
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  const isDepositPolicyQ = /(?:dat\s+coc\s+bao\s+nhieu|coc\s+bao\s+nhieu|coc\s+may\s+phan\s+tram|quy\s+dinh\s+(?:dat\s+)?coc|the\s+chan\s+(?:gi|nhu\s+the\s+nao|bao\s+nhieu)|cu\s+phap.*coc|dat\s+coc.*nhu\s+the\s+nao|dat\s+coc\s+sau|coc\s+sau|chuyen\s+khoan.*sau|5\s*tieng|hoan\s+coc|tien\s+coc.*hoan|chua\s+coc)/i.test(normRawOnly);
  if (hasForceHandoff && !isDepositPolicyQ) {
    setPendingHandoff(threadId, null);
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'FORCE_HANDOFF',
        fastPathOutput: 'SILENT_HANDOFF',
        output: 'SILENT_HANDOFF',
        queryMode: 'SILENT_HANDOFF',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }
  if (hasStockOrBookIntent && !isDepositPolicyQ && !hasForceHandoff && (!hasQtySignal || !hasDateSignal)) {
    const exactV = (restJson.hasUserImage && restJson.visualSearchRes?.confidence === 'high' && restJson.visualSearchRes?.results?.[0])
      ? normalizeProductRecord(restJson.visualSearchRes.results[0])
      : null;
    if (exactV) {
      const simPool = buildSimilarPool(exactV, restJson.visualSearchRes?.results?.slice(1), list);
      saveSessionTopK(threadId, {
        items: [exactV],
        activeProduct: exactV,
        allItems: [exactV, ...simPool],
        offset: 0,
        priceRange: exactV.gp,
        browseUrl: exactV.full_url,
        queryContext: { types: exactV.c ? [exactV.c] : [], colors: exactV.m ? [exactV.m] : [] }
      });
    }
    const imgs = exactV ? (exactV.imgs && exactV.imgs.length ? exactV.imgs : (exactV.full_img ? [exactV.full_img] : [])).slice(0, 2) : [];
    const prefixInfo = exactV ? `dạ mẫu ${exactV.sn} giá thuê ${exactV.gp} — xem tại ${exactV.full_url} — ` : 'dạ ';
    let askMsg = '';
    if (hasQtySignal && !hasDateSignal) {
      const ackQty = extractedBooking.qty ? `shop đã ghi nhận bạn cần ${extractedBooking.qty} rồi ạ, ` : '';
      askMsg = `${prefixInfo}${ackQty}để em báo kho check lịch chính xác bạn cho em xin thêm ngày lấy đồ${hasSizeOrMeasureSignal ? '' : ' và size (chiều cao/cân nặng)'} nha ạ`;
    } else if (hasDateSignal && !hasQtySignal) {
      const ackDate = extractedBooking.date ? `shop đã ghi nhận lịch ${extractedBooking.date} rồi ạ, ` : '';
      askMsg = `${prefixInfo}${ackDate}để em báo kho check lịch chính xác bạn cho em xin thêm số lượng cần thuê${hasSizeOrMeasureSignal ? '' : ' và size (chiều cao/cân nặng)'} nha ạ`;
    } else {
      askMsg = `${prefixInfo}để em báo kho check lịch chính xác bạn cho em xin ngày lấy đồ, số lượng cần thuê và size (chiều cao/cân nặng) nha ạ`;
    }
    setPendingHandoff(threadId, { need: exactV ? `${rawTextOnly} [Mẫu: ${exactV.sku} ${exactV.sn}]` : rawTextOnly });
    const fastOut = JSON.stringify({ message: askMsg, image_urls: imgs });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'SMART_INTAKE_ASK',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'SMART_INTAKE_ASK',
        matchedCount: exactV ? 1 : 0,
        topProducts: exactV ? [exactV] : [],
        top5Products: exactV ? [exactV] : []
      }
    };
  }
  // If user moved on to another topic (not stock/booking and didn't provide date/qty), clear stale pendingHandoff
  if (prevPending && !hasStockOrBookIntent && rawTextOnly.length > 3) {
    setPendingHandoff(threadId, null);
  }

  // Trường hợp khách hỏi theo độ tuổi (ví dụ "đồ cho bé gái 6 tuổi") nhưng chưa nêu chiều cao/cân nặng:
  // Bot hỏi xin chiều cao cân nặng trước, lượt sau khách trả lời số đo -> tự động SILENT_HANDOFF cho nhân viên
  const hasHeightOrWeight = /(?:\b1m\d{1,2}\b|\b\d{1,3}\s*(?:kg|cm)\b|\b(?:cao|nang)\s+\d)/i.test(normRawOnly);
  const isAgeWithoutMeasurements = !restJson.hasUserImage && !hasForceHandoff &&
    /(?:\b\d{1,2}\s*tuổi\b|mầm\s*non|cấp\s*1|tiểu\s*học)/i.test(rawLower) &&
    !hasHeightOrWeight &&
    !/\bsize\b/i.test(normRawOnly);
  if (isAgeWithoutMeasurements) {
    const askAgeMsg = 'dạ để shop kiểm tra đúng mẫu vừa vặn nhất cho bé, bạn cho em xin thêm chiều cao và cân nặng của bé nha ạ';
    setPendingHandoff(threadId, { need: rawTextOnly, stage: 'age_need_measurements' });
    const fastOut = JSON.stringify({ message: askAgeMsg, image_urls: [] });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'SMART_INTAKE_ASK',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'SMART_INTAKE_ASK',
        matchedCount: 0,
        detectedKeywords: {
          skus: [],
          types: [],
          colors: [],
          materials: [],
          genders: ['bé'],
          priceFilter: { minP: null, maxP: null, preferCheapest: false },
          extra: []
        },
        topProducts: [],
        top5Products: []
      }
    };
  }
  const hasHandoffIntent = hasStockOrBookIntent || hasForceHandoff;

  // === FAST-PATH 1: Khách chọn số 1-4 (hoặc "cái đầu / tấm cuối") từ lô vừa gửi ===
  const savedSession = getSessionTopK(threadId, restJson.savedMemory);
  const savedTopK = savedSession?.items || [];
  let pickIdx = -1;
  const numPickMatch = !restJson.hasUserImage && normRawOnly.match(/^(?:(?:da|vang|cho\s+(?:minh|em|toi)\s+hoi)\s+)?(?:(?:chon|lay|xem|hoi|gui)\s+)?(?:(?:so|mau|cai|bo|set|san pham|sp|tam)(?:\s+so)?)?\s*([1-9])(?:\s+(?:gia\s+(?:sao|bao\s+nhieu|the\s+nao|thue)|bao\s+nhieu(?:\s+tien)?|nhieu\s+tien))?(?:\s+(?:nha|nhe|a|di|nao|giup|voi|shop|vay|ak))*$/i);
  if (numPickMatch) {
    pickIdx = parseInt(numPickMatch[1], 10) - 1;
  } else if (!restJson.hasUserImage && savedTopK.length > 0) {
    if (/^(?:cai|tam|bo|mau)?\s*(?:dau|dau tien|thu nhat)\s*(?:nha|nhe|a)?$/i.test(normRawOnly)) pickIdx = 0;
    else if (/^(?:cai|tam|bo|mau)?\s*(?:thu hai|thu 2|giua)\s*(?:nha|nhe|a)?$/i.test(normRawOnly)) pickIdx = 1;
    else if (/^(?:cai|tam|bo|mau)?\s*(?:thu ba|thu 3)\s*(?:nha|nhe|a)?$/i.test(normRawOnly)) pickIdx = 2;
    else if (/^(?:cai|tam|bo|mau)?\s*(?:cuoi|cuoi cung|thu tu|thu 4)\s*(?:nha|nhe|a)?$/i.test(normRawOnly)) pickIdx = savedTopK.length - 1;
  }

  if (pickIdx >= 0 && savedTopK.length > 0 && !savedTopK[pickIdx] && !hasHandoffIntent) {
    const outOfRangeMsg = `dạ hiện em đang gửi ${savedTopK.length} mẫu (1-${savedTopK.length}) nha bạn, bạn chọn số từ 1 đến ${savedTopK.length} hoặc nhắn "xem thêm" để xem tiếp mẫu khác ạ`;
    const fastOut = JSON.stringify({ message: outOfRangeMsg, image_urls: [] });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'PICK_OUT_OF_RANGE',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  if (pickIdx >= 0 && savedTopK[pickIdx] && !hasHandoffIntent) {
    const picked = savedTopK[pickIdx];
    const buyStr = (picked.p && picked.buy) ? ` (mua đứt may đo từ 10 bộ, lẻ tham khảo ${picked.buy}k)` : '';
    const msg = `dạ mẫu số ${pickIdx + 1} (${picked.sn || shortName(picked.n)}) giá ${picked.p ? 'thuê ' : ''}${picked.gp || shortPrice(picked)} nha bạn${buyStr}${availNote(picked)}, xem chi tiết tại ${picked.full_url} ạ, bạn cần mấy bộ và ngày mấy lấy ạ`;
    const imgs = (picked.imgs && picked.imgs.length ? picked.imgs : (picked.full_img ? [picked.full_img] : [])).slice(0, 2);
    const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'PICK_TOPK',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'SPECIFIC_EXACT',
        priceRange: picked.gp || '',
        parentCollectionUrl: '',
        searchUrl: '',
        matchedCollections: [],
        matchedCollectionsJson: '[]',
        detectedKeywords: { pickNumber: pickIdx + 1, skus: picked.sku ? [picked.sku] : [] },
        matchedCount: 1,
        topProducts: [picked],
        top5Products: [picked],
        topProductsJson: JSON.stringify([picked], null, 2),
        top5ProductsJson: JSON.stringify([picked], null, 2)
      }
    };
  }

  // === FAST-PATH 1b: Khách nhắn "xem thêm / mẫu khác / gửi tiếp đi" để phân trang lô 4 mẫu kế ===
  const isPaginationNext = !restJson.hasUserImage && !hasHandoffIntent && savedSession?.allItems?.length > 1 &&
    /^(?:xem\s+them|them\s+mau|con\s+mau\s+khac|mau\s+khac|gui\s+tiep|xem\s+tiep|cho\s+xem\s+them|con\s+nua\s+khong|con\s+k|con\s+khong|next)(?:\s+(?:nha|nhe|a|di|shop|ban))?$/i.test(normRawOnly);
  if (isPaginationNext) {
    const allItems = savedSession.allItems;
    let nextOffset = (savedSession.offset || 0) + 4;
    if (nextOffset >= allItems.length) nextOffset = 0;
    const pageItems = allItems.slice(nextOffset, nextOffset + 4);
    const hasMore = nextOffset + 4 < allItems.length;
    const browseUrl = savedSession.browseUrl || '';
    const msg = formatTopKMessage(pageItems, { priceRange: savedSession.priceRange || '', browseUrl, hasMore, isNextPage: true });
    const imgs = pageItems.map(x => x.full_img).filter(Boolean);
    saveSessionTopK(threadId, { ...savedSession, items: pageItems, offset: nextOffset });
    const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'PAGINATION_NEXT',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'RAG_TOP5',
        hasMore,
        priceRange: savedSession.priceRange || '',
        parentCollectionUrl: browseUrl,
        searchUrl: savedSession.searchUrl || '',
        matchedCollections: [],
        matchedCollectionsJson: '[]',
        detectedKeywords: { pageOffset: nextOffset },
        matchedCount: allItems.length,
        topProducts: pageItems,
        top5Products: pageItems,
        topProductsJson: JSON.stringify(pageItems, null, 2),
        top5ProductsJson: JSON.stringify(pageItems, null, 2)
      }
    };
  }

  // === FAST-PATH 1c: Khách hỏi mẫu tương tự ("cho hỏi thêm vài mẫu giống như này đi" / "mẫu tương tự") dựa trên trí nhớ phiên ===
  const wantsSimilar = !restJson.hasUserImage && !hasHandoffIntent && savedSession &&
    /(?:giong\s+(?:nhu\s+)?(?:nay|vay|the|do|mau\s+nay)|tuong\s+tu|tuong\s+duong|nhu\s+nay|nhu\s+vay|them\s+vai\s+mau|con\s+mau\s+nao\s+nua|mau\s+khac\s+giong)/i.test(normRawOnly);
  if (wantsSimilar) {
    const anchor = savedSession.activeProduct || savedTopK[0] || savedSession.allItems?.[0] || null;
    let simPool = (savedSession.allItems || []).filter(x => !anchor?.u || x.u !== anchor.u);
    if (simPool.length < 4 && anchor) {
      const built = buildSimilarPool(anchor, simPool, list);
      simPool = built;
    }
    if (simPool.length > 0) {
      const simPage = simPool.slice(0, 4);
      const hasMore = simPool.length > 4;
      const prices = simPool.map(p => p.p).filter(v => typeof v === 'number' && v > 0);
      const simRange = prices.length ? (Math.min(...prices) === Math.max(...prices) ? `${Math.min(...prices)}k` : `${Math.min(...prices)}k - ${Math.max(...prices)}k`) : (savedSession.priceRange || '');
      const colHits = anchor?.c ? matchCollections(normVi(anchor.c), [], [], collectionsMap) : [];
      const browseUrl = colHits[0]?.url || savedSession.browseUrl || '';
      const msg = formatTopKMessage(simPage, { priceRange: simRange, browseUrl, hasMore, isNextPage: true });
      const imgs = simPage.map(x => x.full_img).filter(Boolean);
      saveSessionTopK(threadId, {
        ...savedSession,
        items: simPage,
        allItems: simPool,
        offset: 0,
        priceRange: simRange,
        browseUrl
      });
      const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'SIMILAR_FROM_MEMORY',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'RAG_TOP5',
          hasMore,
          priceRange: simRange,
          parentCollectionUrl: browseUrl,
          searchUrl: '',
          matchedCollections: colHits,
          matchedCollectionsJson: JSON.stringify(colHits, null, 2),
          detectedKeywords: { memoryAnchor: anchor?.sku || anchor?.sn || '' },
          matchedCount: simPool.length,
          topProducts: simPage,
          top5Products: simPage,
          topProductsJson: JSON.stringify(simPage, null, 2),
          top5ProductsJson: JSON.stringify(simPage, null, 2)
        }
      };
    }
  }

  // === FAST-PATH 2: Khách gửi link sandoutfit.com/products/<slug> ===
  const urlSlugMatch = rawTextOnly.match(/sandoutfit\.com\/products\/([a-z0-9\-_%]+)/i);
  if (urlSlugMatch && !hasHandoffIntent) {
    const slugTarget = decodeURIComponent(urlSlugMatch[1]).toLowerCase().replace(/\/+$/, '');
    const foundRaw = list.find(p => String(p.u || '').toLowerCase() === slugTarget);
    if (foundRaw) {
      const found = normalizeProductRecord(foundRaw);
      const buyNote = /\bmua\b/i.test(rawLower) ? ' còn mua đứt bên mình nhận may đo từ 10 bộ trở lên ạ' : '';
      const cmats = cleanMaterials(found);
      const matText = cmats.length ? `, chất liệu ${cmats.join(', ')}` : '';
      const colorText = found.m ? `, màu ${found.m}` : '';
      const wantsParts = /(?:thuê lẻ|giá lẻ|từng món|gồm những|tách lẻ)/i.test(rawLower);
      const partsList = wantsParts ? parsePartsList(found.g) : [];
      const partsText = partsList.length > 1
        ? '\ngiá thuê lẻ từng món:\n' + partsList.map(pt => `- ${pt.n}: ${pt.p}`).join('\n')
        : '';
      const msg = `dạ mẫu ${found.sn} bên em giá ${found.p ? 'thuê ' : ''}${found.gp}${colorText}${matText} nha bạn${availNote(found)}, link sản phẩm: ${found.full_url}${partsText}${buyNote} — bạn cần mấy bộ và ngày mấy lấy ạ`;
      const imgs = (found.imgs && found.imgs.length ? found.imgs : (found.full_img ? [found.full_img] : [])).slice(0, 2);
      const simPool = buildSimilarPool(found, [], list);
      saveSessionTopK(threadId, { items: [found], activeProduct: found, allItems: [found, ...simPool], offset: 0, priceRange: found.gp, browseUrl: found.full_url });
      const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'PRODUCT_URL_LOOKUP',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'SPECIFIC_EXACT',
          priceRange: found.gp,
          parentCollectionUrl: '',
          searchUrl: '',
          matchedCollections: [],
          matchedCollectionsJson: '[]',
          detectedKeywords: { productSlug: slugTarget, skus: found.sku ? [found.sku] : [] },
          matchedCount: 1,
          topProducts: [found],
          top5Products: [found],
          topProductsJson: JSON.stringify([found], null, 2),
          top5ProductsJson: JSON.stringify([found], null, 2)
        }
      };
    } else {
      const nfMsg = 'dạ link sản phẩm này em chưa thấy trong kho hiện tại của shop ạ, bạn gửi giúp em ảnh mẫu đồ hoặc nhắn tên/màu trang phục bạn cần tìm để em lọc mẫu tương tự nha';
      const nfOut = JSON.stringify({ message: nfMsg, image_urls: [] });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'PRODUCT_URL_NOT_FOUND',
          fastPathOutput: nfOut,
          output: nfOut,
          queryMode: 'POLICY_OR_CHAT',
          matchedCount: 0,
          topProducts: [],
          top5Products: []
        }
      };
    }
  }

  // === FAST-PATH 2b: Khách hỏi thuê lẻ từng món trong set vừa xem ===
  if (!restJson.hasUserImage && !hasHandoffIntent && savedTopK.length > 0 && /(?:thue le|gia le|tung mon|tach le|gom nhung gi|chi lay ao|chi lay vay|khong lay giay|khong lay boot)/i.test(normRawOnly)) {
    const targetItem = savedTopK.find(x => String(x.g || '').includes('|')) || savedTopK[0];
    const partsList = parsePartsList(targetItem.g);
    if (partsList.length > 1) {
      const msg = `dạ mẫu ${targetItem.sn || shortName(targetItem.n)} có tách thuê lẻ từng món nha bạn:\n` +
        partsList.map(pt => `- ${pt.n}: ${pt.p}`).join('\n') +
        `\nbạn xem thêm tại ${targetItem.full_url} ạ`;
      const imgs = (targetItem.imgs || []).slice(0, 2);
      const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'COMBO_PARTS_DETAIL',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'SPECIFIC_EXACT',
          priceRange: targetItem.gp || '',
          matchedCount: 1,
          topProducts: [targetItem],
          top5Products: [targetItem]
        }
      };
    }
  }

  // === FAST-PATH 2b-acc: Khách hỏi phụ kiện có đi kèm theo bộ đồ không -> chuyển thẳng nhân viên ===
  const asksSuggestPairing = /(?:phoi\s+(?:kem|them|voi|cung)|goi\s+y|nen\s+(?:phoi|mang|deo)|phu\s+kien\s+(?:gi|nao)\s+(?:dep|hop))/i.test(normRawOnly);
  const asksIncludedAccessory = !restJson.hasUserImage && !asksSuggestPairing &&
    /(?:co\s+(?:di\s+)?kem|di\s+kem\s+(?:voi\s+)?(?:tui|non|man|van|quat|giay|boot|phu\s+kien|dao\s+cu|tram|khan|ao|quan|vay|nhu\s+hinh)|kem\s+(?:theo\s+)?(?:tui|non|man|van|quat|giay|boot|phu\s+kien|dao\s+cu|tram|khan)\s+(?:khong|ko|k\b|nhu\s+hinh)|co\s+bao\s+gom\s+(?:tui|non|man|van|quat|giay|boot|phu\s+kien|dao\s+cu))/i.test(normRawOnly);
  if (asksIncludedAccessory) {
    const idxMatch = normRawOnly.match(/(?:bo|mau|set|cai|so)\s*(?:so\s*)?([1-9])\b/i);
    const idxTarget = idxMatch ? savedTopK[Number(idxMatch[1]) - 1] : null;
    const refTarget = idxTarget || savedSession?.activeProduct || savedTopK[0] || null;
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'ACCESSORY_INCLUDED_HANDOFF',
        fastPathOutput: 'SILENT_HANDOFF',
        output: 'SILENT_HANDOFF',
        queryMode: 'SILENT_HANDOFF',
        intakeSummary: {
          originalNeed: refTarget ? `${refTarget.sn || refTarget.n} (${refTarget.sku || ''})` : 'Khách hỏi phụ kiện đi kèm bộ đồ',
          details: rawTextOnly
        },
        detectedKeywords: { types: [], colors: [], materials: [], genders: [] },
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === FAST-PATH 2b+: Hỏi tiếp chi tiết của mẫu vừa xem (activeProduct) ===
  const activeFollowTarget = savedSession?.activeProduct || savedTopK[0] || null;
  const refersExplicitlyToCurrent = /(?:bo\s+nay|mau\s+nay|set\s+nay|cai\s+nay|mau\s+tren|mau\s+vua\s+roi)/i.test(normRawOnly);
  const asksDetailsOrAcc = /(?:bao\s+gom|gom\s+nhung|may\s+mon|chat\s+lieu|vai\s+gi|gia\s+(?:bao\s+nhieu|sao|nhieu|the\s+nao|thue)|bao\s+nhieu\s+tien|nhieu\s+tien)/i.test(normRawOnly);
  const asksAboutCurrentItem =
    !restJson.hasUserImage &&
    !hasHandoffIntent &&
    Boolean(activeFollowTarget) &&
    asksDetailsOrAcc &&
    (refersExplicitlyToCurrent || /(?:bao\s+gom|gom\s+nhung|may\s+mon)/i.test(normRawOnly)) &&
    !/\b(?:so\s+sanh|khac\s+gi|tinh\s+tien|bao\s+nhieu\s+ngay|size\s+gi|\d+\s*(?:bo|cai|set|ngay))\b/i.test(normRawOnly);
  if (asksAboutCurrentItem) {
    const tItem = activeFollowTarget;
    const tSn = tItem.sn || shortName(tItem.n);
    const tGp = tItem.gp || shortPrice(tItem);
    let msg = '';
    if (tItem.g && tItem.g.includes('|') && /(?:bao\s+gom|gom\s+nhung|may\s+mon|chi\s+tiet)/i.test(normRawOnly)) {
      const parts = tItem.g.split('|').map(s => {
        const i = s.lastIndexOf(':');
        return i > 0 ? `${s.slice(0, i).trim()}: ${s.slice(i + 1).trim()}` : s.trim();
      }).filter(Boolean);
      msg = `dạ set ${tSn} gồm các món & giá thuê lẻ nha bạn: ${parts.join(' | ')}. xem chi tiết tại ${tItem.full_url} ạ`;
    } else {
      const cleanMats = cleanMaterials(tItem);
      const matTxt = cleanMats.length ? `, chất ${cleanMats.join('/')}` : '';
      const colTxt = tItem.m ? `, màu ${tItem.m}` : '';
      msg = `dạ mẫu ${tSn} (${tItem.n}) bên em giá thuê ${tGp}${colTxt}${matTxt} nha bạn, chi tiết các món trong set bạn xem tại ${tItem.full_url} ạ`;
    }
    const imgs = (tItem.imgs && tItem.imgs.length ? tItem.imgs : (tItem.full_img ? [tItem.full_img] : [])).slice(0, 2);
    const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'ACTIVE_PRODUCT_FOLLOWUP',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'SPECIFIC_EXACT',
        priceRange: tGp,
        detectedKeywords: { types: [], colors: [], materials: [], genders: [] },
        matchedCount: 1,
        topProducts: [tItem],
        top5Products: [tItem],
        topProductsJson: JSON.stringify([tItem], null, 2),
        top5ProductsJson: JSON.stringify([tItem], null, 2)
      }
    };
  }

  // === FAST-PATH 2c: So sánh 2 mẫu trong lô 1-4 vừa xem ===
  const compareM = !restJson.hasUserImage && !hasHandoffIntent &&
    (normRawOnly.match(/(?:so\s+sanh|khac\s+(?:gi|nhau)).*?([1-9]).*?([1-9])/i) ||
     normRawOnly.match(/(?:mau|cai|bo|so)\s*([1-9])\s*(?:voi|va|hay|vs)\s*(?:mau|cai|bo|so)?\s*([1-9])/i));
  if (compareM) {
    const i1 = parseInt(compareM[1], 10) - 1;
    const i2 = parseInt(compareM[2], 10) - 1;
    if (savedTopK.length >= 2 && i1 !== i2 && savedTopK[i1] && savedTopK[i2]) {
      const a = savedTopK[i1], b = savedTopK[i2];
      const desc = (it, nIdx) => {
        const col = it.m ? `màu ${it.m}` : 'nhiều tông';
        const cm = cleanMaterials(it);
        const mat = cm.length ? `chất ${cm.join('/')}` : '';
        return `${nIdx}. ${it.sn || shortName(it.n)} — ${it.gp || shortPrice(it)} (${[col, mat].filter(Boolean).join(', ')}) ${it.full_url}`;
      };
      const msg = `dạ em so sánh nhanh 2 mẫu bạn chọn nha:\n- ${desc(a, i1 + 1)}\n- ${desc(b, i2 + 1)}\nbạn ưng mẫu nào nhắn số ${i1 + 1} hoặc ${i2 + 1} nha ạ`;
      const imgs = [a.full_img, b.full_img].filter(Boolean);
      const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'COMPARE_TOPK',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'SPECIFIC_EXACT',
          matchedCount: 2,
          topProducts: [a, b],
          top5Products: [a, b]
        }
      };
    } else if (/so\s+sanh/i.test(normRawOnly)) {
      const msg = 'dạ hiện danh sách đang xem chỉ có ' + (savedTopK.length || 0) + ' mẫu nên chưa đủ 2 mẫu để so sánh ạ, bạn nhắn tên đồ/màu muốn tìm để em gửi 4 mẫu rồi so sánh giúp mình nha';
      const fastOut = JSON.stringify({ message: msg, image_urls: [] });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'COMPARE_NO_LIST',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'POLICY_OR_CHAT',
          matchedCount: 0,
          topProducts: [],
          top5Products: []
        }
      };
    }
  }

  // === FAST-PATH 2d: Máy tính báo giá thuê, phụ thu +30%/ngày thêm, cọc 50%, VAT 5% ===
  const hasCalcIntent = /(?:het\s+bao\s+nhieu|tinh\s+tien|tong\s+(?:cong|tien|het)|bao\s+nhieu\s+tien|coc\s+(?:truoc\s+)?bao\s+nhieu|xuat\s+vat|tinh\s+ca\s+vat|them\s+\d+\s*ngay|tre\s+\d+\s*ngay)/i.test(normRawOnly);
  const qtyCalcM = normRawOnly.match(/(\d+)\s*(?:bo|cai|chiec|set|cap)\b/i);
  const daysCalcM = normRawOnly.match(/(\d+)\s*ngay\b/i);
  const priceCalcM = normRawOnly.match(/(\d+(?:[.,]000)?)\s*(?:k|ca|canh|nghin|ngan|d|vnd)\b/i);
  const qtyVal = qtyCalcM ? parseInt(qtyCalcM[1], 10) : 1;
  const daysVal = daysCalcM ? parseInt(daysCalcM[1], 10) : 3;
  let explicitUnit = null;
  if (priceCalcM) {
    const rawU = parseInt(String(priceCalcM[1]).replace(/[.,]/g, ''), 10);
    if (Number.isFinite(rawU) && rawU > 0) explicitUnit = rawU >= 10000 ? Math.round(rawU / 1000) : rawU;
  }
  const sessionAnchor = savedSession?.activeProduct || savedTopK[0] || null;
  const isAnchorSet = Boolean(!explicitUnit && sessionAnchor && sessionAnchor.p_max > sessionAnchor.p && String(sessionAnchor.g || '').includes('|') && (sessionAnchor.p_max >= sessionAnchor.p * 2 || /outfit\s+phối\s+sẵn/i.test(sessionAnchor.n || '')));
  const unitPrice = explicitUnit || (isAnchorSet ? sessionAnchor.p_max : (sessionAnchor?.p > 0 ? sessionAnchor.p : null));
  const explicitQuoteWithUnit = Boolean(explicitUnit && qtyCalcM && daysCalcM && !/(?:duoi|tren|tu|tam|budget|ngan\s+sach)/i.test(normRawOnly));

  if (!restJson.hasUserImage && !hasForceHandoff && !hasStockOrBookIntent && !prevPending && unitPrice &&
      (hasCalcIntent || explicitQuoteWithUnit || (/\bgia\s+sao\b/i.test(normRawOnly) && (qtyVal >= 2 || daysVal >= 4))) &&
      (qtyCalcM || daysCalcM || explicitUnit || /vat|coc/i.test(normRawOnly))) {
    const extraDays = Math.max(0, daysVal - 3);
    const baseTotal = unitPrice * qtyVal;
    const surcharge = Math.round(baseTotal * 0.30 * extraDays);
    const subtotal = baseTotal + surcharge;
    const deposit = Math.round(subtotal * 0.50);
    const vat = Math.round(subtotal * 0.05);
    const totalWithVat = subtotal + vat;
    const wantsVat = /vat|hoa\s+don/i.test(normRawOnly);

    const unitDesc = isAnchorSet ? `cả set ${unitPrice}k/bộ (hoặc thuê lẻ từ ${sessionAnchor.p}k)` : `${unitPrice}k/bộ`;
    const lines = [`dạ em tính tạm chi phí thuê ${qtyVal} bộ (${unitDesc}) trong ${daysVal} ngày nha bạn:`];
    lines.push(`- tiền thuê tiêu chuẩn (3 ngày): ${fmtK(baseTotal)}`);
    if (extraDays > 0) lines.push(`- phụ thu thêm ${extraDays} ngày (+30%/ngày): ${fmtK(surcharge)}`);
    lines.push(`- tạm tính: ${fmtK(subtotal)} | cọc trước 50%: ${fmtK(deposit)}`);
    if (wantsVat) lines.push(`- nếu xuất hóa đơn VAT 5% (+${fmtK(vat)}): tổng ${fmtK(totalWithVat)}`);
    else lines.push(`- (chưa gồm VAT 5%; khi lấy thanh toán phần còn lại + thế chân giấy tờ/tiền mặt)`);
    if (qtyVal >= 10) lines.push(`thuê đoàn ${qtyVal} bộ bạn nhắn thêm ngày lấy để nhân viên báo ưu đãi đoàn nha ạ`);

    const fastOut = JSON.stringify({ message: lines.join('\n'), image_urls: [] });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'PRICE_QUOTE_CALCULATOR',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        matchedCount: 0,
        detectedKeywords: { qtyVal, daysVal, unitPrice, colors: [] },
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === FAST-PATH 2e: Tư vấn size theo chiều cao / cân nặng / độ tuổi bé (chỉ khi KHÔNG kèm số lượng đặt/thuê) ===
  const asksSizeAdvisor = !restJson.hasUserImage && !hasHandoffIntent && !prevPending && !hasQtySignal &&
    /(?:mac\s+size\s+gi|chon\s+size|tu\s+van\s+size|cao\s+1m\d{1,2}|1m\d{1,2}.*?\d{2,3}\s*kg|\d{2,3}\s*kg.*?(?:size|mac\s+vua)|be\s+\d+\s*tuoi.*?(?:size|mac\s+vua))/i.test(normRawOnly);
  if (asksSizeAdvisor) {
    const kgM = normRawOnly.match(/(\d{2,3})\s*kg/i);
    const ageM = normRawOnly.match(/be\s+(\d{1,2})\s*tuoi/i);
    let recSize = 'M - L tùy form';
    if (ageM) {
      const age = parseInt(ageM[1], 10);
      recSize = age <= 5 ? 'Mầm non' : (age <= 10 ? 'Cấp 1' : 'Cấp 2 / S người lớn');
    } else if (kgM) {
      const kg = parseInt(kgM[1], 10);
      if (kg < 48) recSize = 'S';
      else if (kg <= 55) recSize = 'M';
      else if (kg <= 63) recSize = 'L';
      else if (kg <= 72) recSize = 'XL';
      else recSize = 'XXL / Freesize rộng';
    }
    const msg = `dạ với thông số đó bạn tham khảo size ${recSize} nha (tuỳ form từng mẫu đồ biểu diễn có thể xê dịch nhẹ).\nbạn có thể ghé 195/9 nguyễn văn thương (9h-20h) thử trực tiếp & đổi size miễn phí, hoặc nhắn mẫu + ngày lấy để nhân viên đo check size sẵn cho mình nha ạ`;
    const fastOut = JSON.stringify({ message: msg, image_urls: [] });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'SIZE_ADVISOR',
        fastPathOutput: fastOut,
        output: fastOut,
        queryMode: 'POLICY_OR_CHAT',
        matchedCount: 0,
        detectedKeywords: { recSize, colors: [] },
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === FAST-PATH 2f: Gợi ý Đạo cụ & Phụ kiện phối hợp từ kho thật ===
  const isGeneralAccessoryPolicyFaq = !hasActiveCtx &&
    /(?:co\s+phu\s+kien\s+di\s+kem\s+khong|co\s+the\s+thue\s+rieng\s+phu\s+kien|gia\s+da\s+gom\s+phu\s+kien)/i.test(normRawOnly);
  const wantsAccCrossSell = !restJson.hasUserImage && !hasHandoffIntent && !isGeneralAccessoryPolicyFaq &&
    /(?:phu\s+kien|dao\s+cu|phoi\s+(?:them|voi|cung|gi)|di\s+kem\s+gi|them\s+(?:non|quat|khan|man|giay|boot))/i.test(normRawOnly);
  if (wantsAccCrossSell) {
    const anchorCtx = normVi(`${rawTextOnly} ${savedSession?.activeProduct?.sn || ''} ${savedSession?.activeProduct?.c || ''} ${(savedSession?.queryContext?.types || []).join(' ')}`);
    const PAIRING = [
      { test: /(?:ba ba)/i, kws: ['khan ran', 'non la', 'guoc'] },
      { test: /(?:tu than|yem)/i, kws: ['non quai thao', 'man', 'quat', 'van'] },
      { test: /(?:ao dai|viet phuc|nhat binh|co phuc)/i, kws: ['man', 'van', 'quat', 'non', 'hai'] },
      { test: /(?:mua sen|vay sen)/i, kws: ['hoa sen', 'quat lua', 'sen'] },
      { test: /(?:co trang|han phuc|trung hoa)/i, kws: ['tram', 'quat', 'o', 'du', 'kiem', 'sao'] },
      { test: /(?:nhay|hien dai|hiphop|outfit|kpop|disco)/i, kws: ['boot', 'giay', 'kinh', 'xich', 'gang tay'] },
      { test: /(?:dan toc|h mong|thai|kho me|tay nguyen)/i, kws: ['o', 'gui', 'khen', 'man', 'vong'] }
    ];
    let targetKws = ['non', 'quat', 'khan', 'giay', 'man'];
    for (const rule of PAIRING) {
      if (rule.test.test(anchorCtx)) { targetKws = rule.kws; break; }
    }
    const anchorColor = normVi(savedSession?.activeProduct?.m || '');
    const anchorColorWords = anchorColor ? anchorColor.split(',').map(s => s.trim()).filter(Boolean) : [];
    const anchorNonEthnicStyle = /(?:ao dai|viet phuc|ba ba|tu than|nhat binh|co trang|han phuc|hien dai|nhay)/i.test(anchorCtx) &&
      !/(?:dan toc|h mong|tay nguyen|cham|kho me|thai)/i.test(anchorCtx);
    const accScored = [];
    for (const rawP of list) {
      if (!rawP || !rawP.n) continue;
      if (!/(?:đạo cụ|phụ kiện)/i.test(String(rawP.c || ''))) continue;
      const p = normalizeProductRecord(rawP);
      const hay = normVi(`${p.n} ${p.t}`);
      let sc = 0;
      for (const kw of targetKws) {
        if (hasNormWord(hay, kw)) sc += 30;
      }
      if (sc > 0 && p.full_img) {
        if (anchorNonEthnicStyle && /(?:h mong|tay nguyen|cham|kho me|dan toc)/i.test(hay)) sc -= 45;
        if (anchorNonEthnicStyle && /(?:ao dai|co phuc|non la|quai thao|van|tram|quat lua)/i.test(hay)) sc += 25;
        const pColNorm = normVi(`${p.m} ${p.n}`);
        for (const c of anchorColorWords) {
          if (hasNormWord(pColNorm, c)) sc += 20;
        }
        if (sc > 0) accScored.push({ sc, p });
      }
    }
    if (accScored.length > 0) {
      accScored.sort((a, b) => b.sc - a.sc);
      const accAll = accScored.slice(0, 24).map(x => x.p);
      const accPage = accAll.slice(0, 4);
      const accBrowse = 'https://sandoutfit.com/collections/dao-cu-bieu-dien';
      const prices = accAll.map(p => p.p || p.buy).filter(v => typeof v === 'number' && v > 0);
      const accRange = prices.length ? `${Math.min(...prices)}k - ${Math.max(...prices)}k` : '';
      const msg = formatTopKMessage(accPage, { priceRange: accRange, browseUrl: accBrowse, hasMore: accAll.length > 4, isNextPage: false });
      const imgs = accPage.map(x => x.full_img).filter(Boolean);
      saveSessionTopK(threadId, {
        ...(savedSession || {}),
        items: accPage,
        allItems: accAll,
        offset: 0,
        priceRange: accRange,
        browseUrl: accBrowse
      });
      const fastOut = JSON.stringify({ message: msg, image_urls: imgs });
      return {
        json: {
          ...restJson,
          fastPathReply: true,
          fastPathType: 'ACCESSORY_CROSS_SELL',
          fastPathOutput: fastOut,
          output: fastOut,
          queryMode: 'RAG_TOP5',
          hasMore: accAll.length > 4,
          priceRange: accRange,
          parentCollectionUrl: accBrowse,
          browseUrl: accBrowse,
          detectedKeywords: { types: ['phụ kiện'], accKws: targetKws, colors: [] },
          matchedCount: accAll.length,
          topProducts: accPage,
          top5Products: accPage,
          topProductsJson: JSON.stringify(accPage, null, 2),
          top5ProductsJson: JSON.stringify(accPage, null, 2)
        }
      };
    }
  }

  // === RAG HYBRID SCORER ===
  const CLOTHING_TYPES = Array.isArray(ragTaxonomy?.clothing_types) ? ragTaxonomy.clothing_types : DEFAULT_TYPES;
  const ETHNIC_GROUPS = Array.isArray(ragTaxonomy?.ethnic_groups) ? ragTaxonomy.ethnic_groups : [];
  const COUNTRIES = Array.isArray(ragTaxonomy?.countries_cultures) ? ragTaxonomy.countries_cultures : [];
  const OCCASIONS = Array.isArray(ragTaxonomy?.occasions_concepts) ? ragTaxonomy.occasions_concepts : [];
  const SAFE_MATS = Array.isArray(ragTaxonomy?.materials?.safe_materials) ? ragTaxonomy.materials.safe_materials : DEFAULT_SAFE_MATS;
  const SAFE_COLORS = Array.isArray(ragTaxonomy?.colors?.safe_colors) ? ragTaxonomy.colors.safe_colors : DEFAULT_SAFE_COLORS;
  const AMBIG_COLORS = Array.isArray(ragTaxonomy?.colors?.ambiguous_colors) ? ragTaxonomy.colors.ambiguous_colors : DEFAULT_AMBIG_COLORS;
  const GENDERS = Array.isArray(ragTaxonomy?.target_audience) ? ragTaxonomy.target_audience : DEFAULT_GENDERS;

  const baseText = restJson.hasUserImage
    ? `${restJson.rawUserText || ''} ${restJson.visionKeywords || ''}`.trim()
    : rawInput;

  const chatNfcLower = nfc(baseText).toLowerCase();
  const chatNorm = expandZaloSlang(normVi(chatNfcLower));

  const detectedSkus = [...new Set((chatNfcLower.match(/\b[a-z]{2,5}\d{3,5}[a-z]?\b/gi) || []).map(s => s.toUpperCase()))];
  let detectedTypes = matchKeywords(chatNfcLower, chatNorm, [...new Set([...CLOTHING_TYPES, ...ETHNIC_GROUPS, ...COUNTRIES, ...OCCASIONS])]).filter(t => {
    if (t === 'cổ trang' && !hasExactNfcWord(chatNfcLower, 'cổ trang') && /\bco\s+trang\s+phuc\b/i.test(chatNorm)) return false;
    if (t === 'giày' && !hasExactNfcWord(chatNfcLower, 'giày') && /\bgiay\s+to\b/i.test(chatNorm)) return false;
    if (t === 'quần' && !hasExactNfcWord(chatNfcLower, 'quần') && /\bquan\s+(?:\d+|binh\s+thanh|tan\s+binh|tan\s+phu|go\s+vap|phu\s+nhuan|thu\s+duc|binh\s+tan)\b/i.test(chatNorm)) return false;
    if (t === 'vấn' && /\btu\s+van\b/i.test(chatNorm) && !/\b(?:khan\s+van|van\s+toc|doi\s+van|man\s+van)\b/i.test(chatNorm)) return false;
    if (t === 'phụ kiện' && isGeneralAccessoryPolicyFaq) return false;
    return true;
  });
  const ETHNIC_NEED_PREFIX = Array.isArray(ragTaxonomy?.ethnic_groups_need_prefix) ? ragTaxonomy.ethnic_groups_need_prefix : [];
  for (const eg of ETHNIC_NEED_PREFIX) {
    const egNorm = normVi(eg);
    if (new RegExp(`(?:dan\\s+toc|nguoi)\\s+${escapeRe(egNorm)}(?:$|\\s|[,.;:!?/()])`, 'i').test(chatNorm)) {
      if (!detectedTypes.includes(eg)) detectedTypes.push(eg);
    }
  }
  if (detectedTypes.length === 0 && /\b(?:vay|do|trang\s+phuc)\s+mua\b/i.test(chatNorm)) detectedTypes.push('múa');
  if (detectedTypes.length === 0 && /\bkhan\s+ran\b/i.test(chatNorm)) detectedTypes.push('khăn rằn');
  if (detectedTypes.length === 0 && /\b(?:khan\s+lua|khan\s+xep|khan\s+quang|khan\s+choang)\b/i.test(chatNorm)) detectedTypes.push('khăn');
  if (detectedTypes.length === 0 && /\b(?:van\s+toc|doi\s+van)\b/i.test(chatNorm)) detectedTypes.push('vấn');
  if (detectedTypes.length === 0 && /\b(?:vay\s+xoe|vay\s+sen|vay\s+mua|vay\s+yem|chan\s+vay)\b/i.test(chatNorm)) detectedTypes.push('váy');
  if ((detectedTypes.length === 0 || (detectedTypes.length === 1 && detectedTypes[0] === 'múa')) && !restJson.hasUserImage) {
    if (/(?:viet\s+nam\s+oi|hao\s+khi\s+viet\s+nam|dong\s+mau\s+lac\s+hong|dat\s+nuoc\s+tron\s+niem\s+vui|bac\s+kim\s+thang|mua\s+hao\s+khi|co\s+do\s+sao\s+vang)/i.test(chatNorm)) {
      detectedTypes = ['âu lạc', 'cờ đỏ sao vàng', 'áo dài', 'tứ thân'];
    } else if (/(?:tay\s+bac|de\s+mi\s+noi|mua\s+xoe|mua\s+sap)/i.test(chatNorm)) {
      detectedTypes = ['h mông', 'dân tộc'];
    } else if (/(?:mien\s+tay|ao\s+moi\s+ca\s+mau|ve\s+mien\s+tay|ly\s+keo\s+chai)/i.test(chatNorm)) {
      detectedTypes = ['bà ba'];
    } else if (/(?:year\s+end\s+party|\byep\b|gala\s+dinner|tiec\s+cuoi\s+nam|team\s+building)/i.test(chatNorm)) {
      detectedTypes = ['dạ hội', 'hiện đại'];
    } else if (/(?:di\s+bien|du\s+lich\s+bien|bai\s+bien)/i.test(chatNorm)) {
      detectedTypes = ['maxi', 'hawaii'];
    }
  } else if (detectedTypes.length === 1 && detectedTypes[0] === 'đi biển') {
    detectedTypes = ['maxi', 'hawaii'];
  }

  const AMBIG_MATS = new Set(['nhung', 'lụa', 'gấm', 'lông']);
  const matPrevCtx = ['vai', 'chat', 'chat lieu', 'ao dai', 'ba ba', 'tu than', 'nhat binh', 'viet phuc', 'han phuc', 'suon xam', 'co trang', 'vay', 'ao', 'quan', 'bo', 'do', 'yem', 'dan toc', ...detectedTypes.map(normVi)];
  const hasPluralNhungClassifier = /\bnhung\s+(?:bo|mau|cai|chiec|set|mon|loai|thu|gi|nguoi|ai|do|ao|vay|quan|ma|ban|em|khach|hinh|anh|sp)\b/i.test(chatNorm);
  const hasExplicitNhungMat = /(?:vai|chat|chat\s+lieu|ao\s+dai|ba\s+ba|tu\s+than|vay|ao|bo|do|mau)\s+nhung\b/i.test(chatNorm) ||
    /\bnhung\s+(?:tam|the|kim\s+sa|tuyet|tuyen|do|den|xanh|vang|tim|hong|trang|nau|reu)\b/i.test(chatNorm);
  const detectedMaterials = matchKeywords(chatNfcLower, chatNorm, SAFE_MATS).filter(m => {
    if (m === 'nhung') {
      if (hasExplicitNhungMat) return true;
      if (hasPluralNhungClassifier) return false;
      return hasExactNfcWord(chatNfcLower, 'nhung');
    }
    if (AMBIG_MATS.has(m)) {
      const mNorm = normVi(m);
      return hasExactNfcWord(chatNfcLower, m) || matPrevCtx.some(prev => new RegExp(`(?:^|\\s)${escapeRe(prev)}\\s+${escapeRe(mNorm)}(?:$|\\s|[,.;:!?/()])`, 'i').test(chatNorm));
    }
    return true;
  });
  const cleanNfcNoDaHoi = chatNfcLower.replace(/\bdạ\s+(?:hội|tiệc)\b/gi, '');
  if (hasCompatibleViPhrase(cleanNfcNoDaHoi, 'áo da') || hasCompatibleViPhrase(cleanNfcNoDaHoi, 'quần da') ||
      hasCompatibleViPhrase(cleanNfcNoDaHoi, 'váy da') || hasCompatibleViPhrase(cleanNfcNoDaHoi, 'chất da') ||
      hasCompatibleViPhrase(cleanNfcNoDaHoi, 'vải da') || hasCompatibleViPhrase(cleanNfcNoDaHoi, 'bằng da') ||
      hasCompatibleViPhrase(cleanNfcNoDaHoi, 'đồ da') || hasCompatibleViPhrase(cleanNfcNoDaHoi, 'giày da') ||
      hasCompatibleViPhrase(cleanNfcNoDaHoi, 'boot da') || /\bda\s+(?:bóng|lộn|cá|rắn|bong|lon|ca|ran)\b/i.test(cleanNfcNoDaHoi)) {
    if (!detectedMaterials.includes('da')) detectedMaterials.push('da');
  }
  if (hasExactNfcWord(chatNfcLower, 'tơ') || /\b(?:vai|lua|ao\s+dai)\s+to\b/i.test(chatNorm)) {
    detectedMaterials.push('tơ');
  }
  let detectedGenders = matchKeywords(chatNfcLower, chatNorm, GENDERS).filter(g => {
    if (g === 'nam') {
      if (!hasExactNfcWord(chatNfcLower, 'nam') && /\b(?:\d+|nhieu|hang)\s+nam\b/i.test(chatNorm)) return false;
      const withoutRegionNam = chatNorm.replace(/\b(?:viet\s+nam|nam\s+bo|mien\s+nam)\b/gi, '').trim();
      if (!hasNormWord(withoutRegionNam, 'nam')) return false;
    }
    return true;
  });
  const rawDetectedGenders = [...detectedGenders];
  if (detectedGenders.includes('cặp đôi')) {
    detectedGenders = ['cặp đôi'];
  }
  let detectedColors = detectColorsSmart(chatNfcLower, chatNorm, detectedTypes, detectedMaterials, SAFE_COLORS, AMBIG_COLORS).filter(c => {
    if (c === 'đỏ' && !hasExactNfcWord(chatNfcLower, 'đỏ') && /phối\s+đồ(?=\s|$|[.,!?;:])/i.test(chatNfcLower)) return false;
    return true;
  });
  const priceFilter = parsePriceFilter(chatNorm);

  // Context Refinement: khách hỏi "có cái nào giống vậy dưới 150k không" / "màu tím thì sao" sau khi vừa xem mẫu
  if (!restJson.hasUserImage && detectedTypes.length === 0 && detectedSkus.length === 0 && savedSession?.queryContext?.types?.length > 0 &&
      (priceFilter.minP !== null || priceFilter.maxP !== null || priceFilter.preferCheapest || detectedColors.length > 0 || detectedMaterials.length > 0)) {
    detectedTypes = [...savedSession.queryContext.types];
    if (detectedColors.length === 0 && savedSession.queryContext.colors?.length > 0 && (priceFilter.minP !== null || priceFilter.maxP !== null || priceFilter.preferCheapest)) {
      detectedColors = [...savedSession.queryContext.colors];
    }
  }

  const usedNfcWords = new Set(
    [...detectedTypes, ...detectedMaterials, ...rawDetectedGenders, ...detectedGenders, ...detectedColors, ...detectedSkus]
      .flatMap(k => nfc(k).toLowerCase().split(/\s+/))
  );
  // Chỉ giữ extraKws có dấu chính xác hoặc từ không phải hư từ (tách STOPWORDS_NFC cho từ có dấu để không mất "tài", "cô", "tấm", "đôi")
  const extraKws = chatNfcLower
    .replace(/\b(?:việt\s+nam|nam\s+bộ|miền\s+nam)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => {
      if (w.length < 2) return false;
      if (/^\d+(?:k|m\d*|kg|cm|g|h\d*|tr|đ)?$/i.test(w)) return false;
      if (usedNfcWords.has(w)) return false;
      if (hasViDiacritic(w)) return !STOPWORDS_NFC.has(normToneStyle(w));
      return !STOPWORDS.has(normVi(w));
    });
  const extraPhrases = [];
  for (let i = 0; i < extraKws.length - 1; i++) {
    extraPhrases.push(`${extraKws[i]} ${extraKws[i + 1]}`);
  }

  const userWantsAccessory = detectedTypes.some(t => /(?:đạo cụ|phụ kiện|mấn|vấn|quạt|nón|giày|boot|tóc giả|khăn|guốc|hài|trâm|hoa\s+sen|cành|gùi|khèn)/i.test(t));
  const BROAD_GROUP_TYPES = new Set(['dân tộc', 'việt phục', 'cổ phục', 'các nước', 'truyền thống', 'trang phục truyền thống', 'hóa trang', 'cosplay', 'đạo cụ', 'phụ kiện']);
  const GENERIC_GARMENT_TYPES = new Set(['váy', 'áo', 'quần', 'đầm', 'đồ', 'múa', 'trang phục', 'biểu diễn', 'văn nghệ']);
  const specificTypes = detectedTypes.filter(t => !BROAD_GROUP_TYPES.has(t));
  const concreteTypes = specificTypes.filter(t => !GENERIC_GARMENT_TYPES.has(t));
  const baseRequiredTypes = concreteTypes.length > 0 ? concreteTypes : (specificTypes.length > 0 ? specificTypes : detectedTypes);
  const matchedCollections = matchCollections(chatNorm, baseRequiredTypes, detectedGenders, collectionsMap);
  const wantsThaiEthnic = detectedTypes.includes('thái') && !detectedTypes.includes('thái lan');

  function scoreCatalog({ requireMaterial = true, requireColor = true, requireGender = true, reqTypes = baseRequiredTypes } = {}) {
    const res = [];
    for (const rawP of list) {
      if (!rawP || !rawP.n) continue;
      const p = normalizeProductRecord(rawP);
      const nNfc = p.n.toLowerCase();
      const cNfc = p.c.toLowerCase();
      const mNfc = p.m.toLowerCase();
      const tNfc = p.t.toLowerCase();

      const nNorm = normVi(nNfc);
      const cNorm = normVi(cNfc);
      const mNorm = normVi(mNfc);
      const tNorm = normVi(tNfc);

      const bareProdName = nNfc.replace(/^[a-z]{2,5}\d{3,5}[a-z]?\s*/i, '').trim();
      const isAccessoryProduct = /(?:đạo cụ|phụ kiện)/i.test(cNfc) ||
        /^D[A-Z]{2}\d{3,}/i.test(p.sku || '') ||
        /^(?:mấn|vấn|quạt|nón|khăn|trâm|cài\s+tóc|giày|boot|guốc|hài|tóc\s+giả|mặt\s+nạ|găng\s+tay|bông\s+tai|vòng\s+cổ|thắt\s+lưng)\b/i.test(bareProdName);
      if (!userWantsAccessory && detectedSkus.length === 0 && detectedTypes.length > 0 && isAccessoryProduct) {
        continue;
      }
      if (wantsThaiEthnic && (nNorm.includes('thai lan') || cNorm.includes('thai lan') || nNorm.includes('kho me'))) {
        continue;
      }

      let skuScore = 0, typeScore = 0, requiredTypeScore = 0, colorScore = 0, materialScore = 0, genderScore = 0, extraScore = 0;

      for (const sku of detectedSkus) {
        if (p.sku === sku || (Array.isArray(p.skus) && p.skus.includes(sku)) || nNorm.includes(sku.toLowerCase())) {
          skuScore += 220;
        }
      }

      for (const t of detectedTypes) {
        const kwNorm = normVi(t);
        const nForT = t === 'áo dài' ? nNfc.replace(/\báo\s+dài\s+tay\b/gi, 'áo tay dài') : nNfc;
        let hitScore = 0;
        if (hasExactNfcWord(nForT, t)) hitScore += 32;
        else if (hasCompatibleViPhrase(nForT, t)) hitScore += 22;
        if (hasExactNfcWord(cNfc, t)) hitScore += 22;
        else if (hasCompatibleViPhrase(cNfc, t)) hitScore += 15;
        if (hasCompatibleViPhrase(tNfc, t)) hitScore += 14;
        if (hitScore === 0 && hasCompatibleViPhrase(mNfc, t)) hitScore += 5;

        typeScore += hitScore;
        if (reqTypes.includes(t)) requiredTypeScore += hitScore;
      }

      for (const col of detectedColors) {
        const colNorm = normVi(col);
        const isAmbigCol = AMBIG_COLORS.includes(col);
        if (mNfc === col) colorScore += 45;
        else if (hasExactNfcWord(mNfc, col)) colorScore += 30;
        else if (!isAmbigCol && hasNormWord(mNorm, colNorm)) colorScore += 18;
        if (hasExactNfcWord(nNfc, col)) colorScore += 20;
        else if (!isAmbigCol && hasNormWord(nNorm, colNorm)) colorScore += 12;
        if (hasExactNfcWord(tNfc, col)) colorScore += 10;
        else if (!isAmbigCol && hasNormWord(tNorm, colNorm)) colorScore += 8;
      }

      for (const mat of detectedMaterials) {
        const matNorm = normVi(mat);
        const isAmbigMat = mat === 'da' || mat === 'tơ';
        if (hasExactNfcWord(nNfc, mat) || (!isAmbigMat && hasNormWord(nNorm, matNorm))) {
          materialScore += 45;
        } else if (p.mat.includes(mat) || (!isAmbigMat && hasNormWord(tNorm, matNorm))) {
          materialScore += 15;
        }
      }

      for (const g of detectedGenders) {
        const gTarget = (g === 'bé' || g === 'trẻ em') ? 'trẻ em' : g;
        if (gTarget === 'trẻ em') {
          if (isKidsProduct(p)) genderScore += 35;
        } else {
          const gNorm = normVi(gTarget);
          if (p.gen.includes(gTarget) || hasNormWord(nNorm, gNorm) || hasNormWord(cNorm, gNorm) || hasNormWord(tNorm, gNorm)) {
            genderScore += 25;
          }
        }
      }

      let phraseHit = false;
      if (detectedTypes.length === 0 && extraPhrases.length > 0) {
        for (const ph of extraPhrases) {
          if (hasCompatibleViPhrase(nNfc, ph) || hasCompatibleViPhrase(tNfc, ph) || hasCompatibleViPhrase(cNfc, ph)) {
            extraScore += 80;
            phraseHit = true;
          }
        }
      }
      for (const kw of extraKws) {
        if (hasExactNfcWord(nNfc, kw)) extraScore += 12;
        if (hasExactNfcWord(cNfc, kw)) extraScore += 8;
        if (hasExactNfcWord(mNfc, kw)) extraScore += 8;
        if (hasExactNfcWord(tNfc, kw)) extraScore += 8;
      }

      if (detectedSkus.length === 0 && reqTypes.length > 0 && requiredTypeScore === 0) continue;
      if (requireColor && detectedSkus.length === 0 && detectedColors.length > 0 && colorScore === 0) continue;
      if (requireMaterial && detectedSkus.length === 0 && detectedMaterials.length > 0 && materialScore === 0) continue;
      if (requireGender && detectedSkus.length === 0 && detectedGenders.length > 0) {
        if (genderScore === 0) continue;
        const wantsNu = detectedGenders.includes('nữ') && !detectedGenders.includes('nam');
        const wantsNam = detectedGenders.includes('nam') && !detectedGenders.includes('nữ');
        if (wantsNu && p.gen.includes('nam') && !p.gen.includes('nữ')) continue;
        if (wantsNam && p.gen.includes('nữ') && !p.gen.includes('nam')) continue;
      }

      if (priceFilter.minP !== null && (p.p === null || p.p < priceFilter.minP)) continue;
      if (priceFilter.maxP !== null && (p.p === null || p.p > priceFilter.maxP)) continue;

      let totalScore = skuScore + typeScore + colorScore + materialScore + genderScore + extraScore;
      if (typeScore > 0 && colorScore > 0) totalScore += 65;
      if (typeScore > 0 && materialScore > 0) totalScore += 35;
      if (typeScore > 0 && genderScore > 0) totalScore += 25;

      if (totalScore <= 0) continue;

      res.push({ score: totalScore, _phraseHit: phraseHit, ...p });
    }
    return res;
  }

  let scored = scoreCatalog({ requireMaterial: true, requireColor: true, requireGender: true, reqTypes: baseRequiredTypes });
  if (restJson.hasUserImage && scored.length === 0 && concreteTypes.length > 0 && specificTypes.length > concreteTypes.length) {
    scored = scoreCatalog({ requireMaterial: true, requireColor: true, requireGender: true, reqTypes: specificTypes });
  }
  if (scored.length === 0 && detectedGenders.length > 0) {
    scored = scoreCatalog({ requireMaterial: true, requireColor: true, requireGender: false, reqTypes: baseRequiredTypes });
  }
  if (restJson.hasUserImage && scored.length === 0) {
    scored = scoreCatalog({ requireMaterial: false, requireColor: true, requireGender: true });
    if (scored.length === 0) scored = scoreCatalog({ requireMaterial: false, requireColor: true, requireGender: false });
    if (scored.length === 0) scored = scoreCatalog({ requireMaterial: false, requireColor: false, requireGender: true });
  }

  if (detectedTypes.length === 0 && detectedSkus.length === 0 && extraPhrases.length > 0) {
    const exactPhraseMatches = scored.filter(x => x._phraseHit);
    if (exactPhraseMatches.length > 0) scored = exactPhraseMatches;
  }

  const isPolicyQuery = detectedTypes.length === 0 && detectedSkus.length === 0 && detectedMaterials.length === 0 && detectedColors.length === 0 && (
    /(?:dia\s+chi|o\s+dau|cho\s+nao|chi\s+nhanh|khu\s+vuc\s+nao|gio\s+mo\s+cua|mo\s+cua.*may\s+gio|may\s+gio|dong\s+cua|ngoai\s+gio|quy\s+dinh|the\s+chan|dat\s+coc|tien\s+coc|cu\s+phap|chuyen\s+khoan|5\s*tieng|phu\s+thu|tre\s+\d*\s*ngay|(?:lay|thue|giu|muon|qua)\s+\d+\s*ngay|(?:duoc|toi\s+da|thue\s+duoc|mot\s+lan)\s+may\s+ngay|bao\s+nhieu\s+ngay|tra\s+(?:cham|tre)|qua\s+han|giat\s+ui|tu\s+giat|lam\s+rach|dinh\s+ban|hu\s+hong|den\s+bu|doi\s+size|bang\s+size|hoa\s+don|vat|hop\s+dong|chung\s+tu|hotline|so\s+dien\s+thoai|sdt|lien\s+he|giao\s+qua|giao\s+hang|giao\s+dung\s+gio|giao\s+tre|book\s+ship|phi\s+ship|grab|ahamove|xanh\s+sm|ship\s+(?:qua\s+)?(?:quan|noi\s+thanh|hcm|sai\s+gon)|gia\s+thue\s+bao\s+nhieu|thue\s+1\s+ngay|thue\s+24\s*(?:h|gio)|goi\s+thue\s+24|huy\s+don|huy\s+duoc|co\s+huy|hoan\s+coc|hoan\s+lai|hoan\s+tien|feedback|uu\s+dai|khuyen\s+mai|gia\s+(?:shop\s+)?(?:hoi\s+)?cao|mac\s+qua|dat\s+qua|shop\s+khac.*re\s+hon|xin\s+giam\s+gia|suy\s+nghi\s+them|phan\s+van|giu\s+do.*chua\s+coc|nho\s+nguoi\s+khac\s+nhan|cao\s+diem|phan\s+hoi\s+cham|rep\s+cham|chua\s+(?:thay\s+)?(?:tra\s+loi|rep)|khong\s+(?:thay\s+)?(?:tra\s+loi|rep)|hoi\s+hoai|nhan\s+hoai|nhan\s+nhieu\s+lan|doi\s+lau|cho\s+lau|can\s+gap|don\s+gap|ho\s+tro\s+gap|zalo\s+ca\s+nhan|giong\s+hinh|co\s+video|phan\s+anh\s+dich\s+vu|tu\s+van\s+phoi\s+(?:do\s+)?theo\s+nhom|co\s+phu\s+kien\s+di\s+kem\s+khong|co\s+the\s+thue\s+rieng\s+phu\s+kien|gia\s+da\s+gom\s+phu\s+kien|cam\s+on|thank)/i.test(chatNorm) ||
    (/\b\d{1,2}h\b/i.test(chatNorm) && /(?:mo|cua|shop|don|lam\s+viec)/i.test(chatNorm))
  );

  if (isPolicyQuery) scored.length = 0;

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (priceFilter.preferCheapest) return (a.p || 9999) - (b.p || 9999);
    return 0;
  });

  // Merge Docker Visual Search if available and high confidence
  const vsRes = restJson.visualSearchRes;
  if (restJson.hasUserImage && vsRes && Array.isArray(vsRes.results) && vsRes.results.length > 0) {
    if (vsRes.confidence === 'high') {
      const exactV = normalizeProductRecord(vsRes.results[0]);
      const simPool = buildSimilarPool(exactV, vsRes.results.slice(1), list);
      const colHits = exactV.c ? matchCollections(normVi(exactV.c), [], [], collectionsMap) : [];
      const simBrowseUrl = colHits[0]?.url || exactV.full_url;
      const imgs = (exactV.imgs && exactV.imgs.length ? exactV.imgs : (exactV.full_img ? [exactV.full_img] : [])).slice(0, 2);
      const buyNote = /\bmua\b/i.test(rawLower) ? ' còn mua đứt bên mình nhận may đo từ 10 bộ trở lên ạ' : '';
      const askTail = hasQtySignal && !hasDateSignal
        ? ` — shop đã ghi nhận bạn cần ${extractedBooking.qty || 'số lượng trên'}, bạn cho em xin ngày lấy đồ nha ạ`
        : (hasDateSignal && !hasQtySignal
            ? ` — shop đã ghi nhận lịch ${extractedBooking.date || 'trên'}, bạn cần thuê mấy bộ ạ`
            : ' — bạn cần mấy bộ và ngày mấy lấy ạ');
      const fastOut = JSON.stringify({
        message: `dạ mẫu ${exactV.sn} bên em giá ${exactV.p ? 'thuê ' : ''}${exactV.gp} nha bạn${availNote(exactV)}, xem chi tiết tại ${exactV.full_url}${buyNote}${askTail}`,
        image_urls: imgs
      });
      saveSessionTopK(threadId, {
        items: [exactV],
        activeProduct: exactV,
        allItems: [exactV, ...simPool],
        offset: 0,
        priceRange: exactV.gp,
        browseUrl: simBrowseUrl,
        queryContext: {
          types: exactV.c ? [exactV.c] : [],
          colors: exactV.m ? exactV.m.split(',').map(s => s.trim()).filter(Boolean) : [],
          materials: exactV.mat || [],
          genders: exactV.gen || []
        }
      });
      if (!hasHandoffIntent) {
        return {
          json: {
            ...restJson,
            fastPathReply: true,
            fastPathType: 'VISUAL_VECTOR_EXACT',
            fastPathOutput: fastOut,
            output: fastOut,
            queryMode: 'SPECIFIC_EXACT',
            priceRange: exactV.gp,
            parentCollectionUrl: simBrowseUrl,
            matchedCount: 1,
            topProducts: [exactV],
            top5Products: [exactV]
          }
        };
      }
    } else if (vsRes.confidence === 'medium') {
      const merged = [];
      const seenU = new Set();
      for (const r of vsRes.results) {
        const nr = normalizeProductRecord(r);
        if (nr.u && !seenU.has(nr.u)) { seenU.add(nr.u); merged.push({ score: 90, ...nr }); }
      }
      for (const s of scored) {
        if (s.u && !seenU.has(s.u) && merged.length < 24) { seenU.add(s.u); merged.push(s); }
      }
      scored = merged;
    } else if (vsRes.confidence === 'low' || vsRes.confidence === 'none') {
      // Visual similarity too low -> do not guess wrong outfits; immediately bot off & hand off to staff
      const hasStrongTextOrSku = detectedSkus.length > 0 || (detectedTypes.length > 0 && scored.length >= 2);
      if (!hasStrongTextOrSku) {
        setPendingHandoff(threadId, null);
        return {
          json: {
            ...restJson,
            fastPathReply: true,
            fastPathType: 'LOW_VISUAL_SIMILARITY_HANDOFF',
            fastPathOutput: 'SILENT_HANDOFF',
            output: 'SILENT_HANDOFF',
            queryMode: 'SILENT_HANDOFF',
            handoffReason: 'Ảnh trang phục có độ giống với kho quá thấp / chưa có mẫu khớp rõ',
            matchedCount: 0,
            topProducts: [],
            top5Products: []
          }
        };
      }
    }
  } else if (restJson.hasUserImage && scored.length === 0) {
    // Customer sent an image with zero matching items in catalog -> bot off & hand off to staff
    setPendingHandoff(threadId, null);
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'IMAGE_NO_MATCH_HANDOFF',
        fastPathOutput: 'SILENT_HANDOFF',
        output: 'SILENT_HANDOFF',
        queryMode: 'SILENT_HANDOFF',
        handoffReason: 'Không tìm thấy mẫu trang phục khớp ảnh trong kho',
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  // === MULTI-ATTRIBUTE PAIRING & BALANCED TOP-4 (Chống ghép chéo Màu×Giới tính, Loại×Giới tính, Loại×Màu) ===
  const itemMatchesColorPair = (p, col) => {
    const colNorm = normVi(col);
    const mNormP = normVi(p.m || '');
    const nNormP = normVi(p.n || '');
    const tNormP = normVi(p.t || '');
    return hasNormWord(mNormP, colNorm) || hasNormWord(nNormP, colNorm) || hasNormWord(tNormP, colNorm);
  };
  const itemMatchesGenderPair = (p, g) => {
    const gNorm = normVi(g);
    const nNormP = normVi(p.n || '');
    const cNormP = normVi(p.c || '');
    const tNormP = normVi(p.t || '');
    const hasNam = hasNormWord(nNormP, 'nam') || hasNormWord(cNormP, 'nam') || hasNormWord(tNormP, 'nam') || hasNormWord(nNormP, 'be trai');
    const hasNu = hasNormWord(nNormP, 'nu') || hasNormWord(cNormP, 'nu') || hasNormWord(tNormP, 'nu') || hasNormWord(nNormP, 'be gai');
    const hasKid = isKidsProduct(p);
    if (gNorm === 'nam') return hasNam && !hasNu;
    if (gNorm === 'nu') return hasNu && !hasNam;
    if (gNorm === 'be trai') return (hasNormWord(nNormP, 'be trai') || (hasKid && hasNam)) && !hasNu;
    if (gNorm === 'be gai') return (hasNormWord(nNormP, 'be gai') || (hasKid && hasNu)) && !hasNam;
    if (gNorm === 'tre em' || gNorm === 'be') return hasKid;
    return hasNormWord(`${nNormP} ${cNormP} ${tNormP}`, gNorm);
  };
  const itemMatchesTypePair = (p, tp) => {
    const tNfcL = String(tp || '').toLowerCase();
    const nL = String(p.n || '').toLowerCase();
    const cL = String(p.c || '').toLowerCase();
    const tL = String(p.t || '').toLowerCase();
    return hasCompatibleViPhrase(nL, tNfcL) || hasCompatibleViPhrase(cL, tNfcL) || hasCompatibleViPhrase(tL, tNfcL);
  };

  let pairedGroups = null;
  if (!restJson.hasUserImage && scored.length > 0) {
    // 1. Color × Gender pairs (e.g. "màu đỏ cho nam và vàng cho nữ", "nam màu đỏ nữ màu vàng", "nam đỏ nữ vàng")
    if (detectedColors.length >= 2 && detectedGenders.length >= 2) {
      const cgPairs = [];
      for (const col of detectedColors) {
        const cEsc = escapeRe(normVi(col));
        for (const g of detectedGenders) {
          const gEsc = escapeRe(normVi(g));
          const p1 = new RegExp(`(?:^|\\s)(?:mau\\s+)?${cEsc}(?:\\s+(?:cho|cua|danh\\s+cho))?\\s+${gEsc}(?:$|\\s|[,.;:!?/()])`, 'i');
          const p2 = new RegExp(`(?:^|\\s)${gEsc}(?:\\s+(?:mac|thue|lay|chon|mau))?\\s+(?:mau\\s+)?${cEsc}(?:$|\\s|[,.;:!?/()])`, 'i');
          if (p1.test(chatNorm) || p2.test(chatNorm)) {
            if (!cgPairs.some(x => x.col === col && x.g === g)) cgPairs.push({ col, g });
          }
        }
      }
      if (cgPairs.length >= 2) {
        const exactBuckets = cgPairs.map(pair =>
          scored.filter(p => itemMatchesColorPair(p, pair.col) && itemMatchesGenderPair(p, pair.g))
        );
        if (exactBuckets.some(b => b.length > 0)) {
          pairedGroups = exactBuckets;
        }
      }
    }
    // 2. Type × Gender pairs (e.g. "áo dài cho nữ và vest cho nam", "nam mặc vest nữ mặc áo dài")
    if (!pairedGroups && baseRequiredTypes.length >= 2 && detectedGenders.length >= 2) {
      const tgPairs = [];
      for (const tp of baseRequiredTypes) {
        const tEsc = escapeRe(normVi(tp));
        for (const g of detectedGenders) {
          const gEsc = escapeRe(normVi(g));
          const p1 = new RegExp(`(?:^|\\s)${tEsc}(?:\\s+(?:cho|cua|danh\\s+cho))?\\s+${gEsc}(?:$|\\s|[,.;:!?/()])`, 'i');
          const p2 = new RegExp(`(?:^|\\s)${gEsc}(?:\\s+(?:mac|thue|lay|bo|do))?\\s+${tEsc}(?:$|\\s|[,.;:!?/()])`, 'i');
          if (p1.test(chatNorm) || p2.test(chatNorm)) {
            if (!tgPairs.some(x => x.tp === tp && x.g === g)) tgPairs.push({ tp, g });
          }
        }
      }
      if (tgPairs.length >= 2) {
        const exactBuckets = tgPairs.map(pair =>
          scored.filter(p => itemMatchesTypePair(p, pair.tp) && itemMatchesGenderPair(p, pair.g))
        );
        if (exactBuckets.some(b => b.length > 0)) {
          pairedGroups = exactBuckets;
        }
      }
    }
    // 3. Type × Color pairs (e.g. "áo dài đỏ và bà ba vàng", "vest đen với đầm đỏ")
    if (!pairedGroups && baseRequiredTypes.length >= 2 && detectedColors.length >= 2) {
      const tcPairs = [];
      for (const tp of baseRequiredTypes) {
        const tEsc = escapeRe(normVi(tp));
        for (const col of detectedColors) {
          const cEsc = escapeRe(normVi(col));
          const p1 = new RegExp(`(?:^|\\s)${tEsc}(?:\\s+mau)?\\s+${cEsc}(?:$|\\s|[,.;:!?/()])`, 'i');
          if (p1.test(chatNorm)) {
            if (!tcPairs.some(x => x.tp === tp && x.col === col)) tcPairs.push({ tp, col });
          }
        }
      }
      if (tcPairs.length >= 2) {
        const exactBuckets = tcPairs.map(pair =>
          scored.filter(p => itemMatchesTypePair(p, pair.tp) && itemMatchesColorPair(p, pair.col))
        );
        if (exactBuckets.some(b => b.length > 0)) {
          pairedGroups = exactBuckets;
        }
      }
    }
    // 4. Unpaired multi-gender or multi-color balance (e.g. "bà ba cho nam và nữ" or "bà ba đỏ và vàng")
    if (!pairedGroups && detectedGenders.length >= 2) {
      const gBuckets = detectedGenders.map(g => scored.filter(p => itemMatchesGenderPair(p, g)));
      if (gBuckets.filter(b => b.length > 0).length >= 2) pairedGroups = gBuckets;
    } else if (!pairedGroups && detectedColors.length >= 2) {
      const cBuckets = detectedColors.map(c => scored.filter(p => itemMatchesColorPair(p, c)));
      if (cBuckets.filter(b => b.length > 0).length >= 2) pairedGroups = cBuckets;
    }
  }

  let diversified = [];
  if (pairedGroups && pairedGroups.some(b => b.length > 0)) {
    const divBuckets = pairedGroups.map(b => diversifyTop(b, 30));
    const seenU = new Set();
    let round = 0;
    while (diversified.length < 60) {
      let added = false;
      for (const b of divBuckets) {
        if (round < b.length) {
          const cand = b[round];
          const key = cand.u || cand.sku || cand.n;
          if (!seenU.has(key)) {
            seenU.add(key);
            diversified.push(cand);
          }
          added = true;
        }
      }
      if (!added) break;
      round++;
    }
    scored = diversified;
  } else {
    diversified = diversifyTop(scored, 60);
  }
  const allProducts = diversified.map(({ score, _phraseHit, ...rest }) => rest);
  const page4Products = allProducts.slice(0, 4);
  const snCounts = {};
  for (const p of page4Products) {
    const k = normVi(p.sn || '');
    if (k) snCounts[k] = (snCounts[k] || 0) + 1;
  }
  for (const p of page4Products) {
    const k = normVi(p.sn || '');
    if (k && snCounts[k] > 1) {
      const tag = p.sku || (p.m ? `Màu ${p.m}` : '');
      if (tag && !normVi(p.sn).includes(normVi(tag))) p.sn = `${p.sn} (${tag})`;
    }
  }

  const rawPrices = scored.map(p => p.p).filter(v => typeof v === 'number' && v > 0);
  const cleanPrices = !userWantsAccessory ? rawPrices.filter(v => v >= 30) : rawPrices;
  const allPrices = cleanPrices.length ? cleanPrices : rawPrices;
  let priceRange = '';
  if (allPrices.length > 0) {
    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    priceRange = minP === maxP ? `${minP}k` : `${minP}k - ${maxP}k`;
  }

  const hasPriceFilter = priceFilter.minP !== null || priceFilter.maxP !== null || priceFilter.preferCheapest;
  const onlyGeneralAudience =
    detectedTypes.length === 0 &&
    detectedSkus.length === 0 &&
    detectedColors.length === 0 &&
    detectedMaterials.length === 0 &&
    !hasPriceFilter &&
    !restJson.hasUserImage &&
    extraKws.length < 2 &&
    detectedGenders.length > 0 &&
    matchedCollections.length > 0;
  const hasSpecificSignal =
    detectedSkus.length > 0 ||
    detectedColors.length > 0 ||
    detectedMaterials.length > 0 ||
    (detectedGenders.length > 0 && !onlyGeneralAudience) ||
    hasPriceFilter ||
    Boolean(restJson.hasUserImage) ||
    extraKws.length >= 2;

  let queryMode = 'POLICY_OR_CHAT';
  if (isPolicyQuery) queryMode = 'POLICY_OR_CHAT';
  else if (detectedSkus.length > 0) queryMode = 'SPECIFIC_EXACT';
  else if ((detectedTypes.length > 0 || matchedCollections.length > 0) && !hasSpecificSignal) queryMode = 'GENERAL_CATEGORY';
  else if (allProducts.length >= 2) queryMode = 'RAG_TOP5';
  else if (allProducts.length === 1) queryMode = 'SPECIFIC_EXACT';
  else if (hasSpecificSignal && (detectedTypes.length > 0 || detectedColors.length > 0 || detectedMaterials.length > 0 || hasPriceFilter)) queryMode = 'NO_EXACT_MATCH';
  else if (matchedCollections.length > 0) queryMode = 'GENERAL_CATEGORY';

  // Broad bare "váy"/"đầm" without subtype/color/budget: ask clarifying style instead of mislinking to "Áo Tứ Thân / Váy Yếm"
  const isBareBroadDressQuery =
    queryMode === 'GENERAL_CATEGORY' &&
    concreteTypes.length === 0 &&
    baseRequiredTypes.length > 0 &&
    baseRequiredTypes.every(t => t === 'váy' || t === 'đầm') &&
    !hasSpecificSignal &&
    extraKws.length === 0;
  if (isBareBroadDressQuery) {
    const clarifyOut = JSON.stringify({
      message: 'dạ bên em có nhiều dòng váy/đầm khác nhau (đầm dạ hội, váy múa hiện đại, váy công chúa, váy maxi, váy yếm...) ạ. Bạn đang tìm kiểu váy nào, màu sắc hay tầm giá bao nhiêu để em lọc đúng mẫu gửi bạn chọn nha',
      image_urls: []
    });
    return {
      json: {
        ...restJson,
        fastPathReply: true,
        fastPathType: 'CLARIFY_BROAD_GARMENT',
        fastPathOutput: clarifyOut,
        output: clarifyOut,
        queryMode: 'GENERAL_CATEGORY',
        hasMore: false,
        priceRange: '',
        matchedCollections: [],
        matchedCollectionsJson: '[]',
        detectedKeywords: { skus: [], types: detectedTypes, colors: [], materials: [], genders: [], priceFilter, extra: [] },
        matchedCount: 0,
        topProducts: [],
        top5Products: []
      }
    };
  }

  const parentCollectionUrl = matchedCollections[0]?.url || '';
  const searchTerms = [...detectedTypes, ...detectedMaterials, ...detectedColors].join(' ').trim();
  const searchUrl = searchTerms ? 'https://sandoutfit.com/search?type=product&q=' + encodeURIComponent(searchTerms) : '';
  const browseUrl = parentCollectionUrl || searchUrl;
  const hasMore = allProducts.length > 4;

  if ((queryMode === 'RAG_TOP5' || queryMode === 'SPECIFIC_EXACT') && page4Products.length > 0 && threadId) {
    saveSessionTopK(threadId, {
      items: page4Products,
      allItems: allProducts,
      offset: 0,
      priceRange,
      browseUrl,
      searchUrl,
      queryContext: { types: detectedTypes, colors: detectedColors, materials: detectedMaterials, genders: detectedGenders }
    });
  }

  const compactTop4 = page4Products.map((p, i) => ({
    stt: i + 1,
    sku: p.sku,
    nhom: p.nhom || (isKidsProduct(p) ? 'Trẻ em' : 'Người lớn'),
    sn: p.sn || shortName(p.n),
    gp: p.gp || shortPrice(p),
    m: p.m,
    g: p.g,
    full_url: p.full_url,
    full_img: p.full_img
  }));

  const activeAnchor = savedSession?.activeProduct || savedTopK[0] || null;
  const activeMemorySummary = activeAnchor
    ? `${activeAnchor.sku || ''} ${activeAnchor.sn || shortName(activeAnchor.n)} — giá ${activeAnchor.gp || shortPrice(activeAnchor)} (${activeAnchor.full_url})`.trim()
    : '';

  return {
    json: {
      ...restJson,
      fastPathReply: false,
      queryMode,
      hasMore,
      activeMemorySummary,
      extractedBooking,
      priceRange,
      parentCollectionUrl,
      searchUrl,
      browseUrl,
      matchedCollections,
      matchedCollectionsJson: JSON.stringify(matchedCollections, null, 2),
      detectedKeywords: {
        skus: detectedSkus,
        types: detectedTypes,
        colors: detectedColors,
        materials: detectedMaterials,
        genders: detectedGenders,
        priceFilter,
        extra: extraKws
      },
      matchedCount: scored.length,
      topProducts: allProducts.slice(0, 12),
      top5Products: page4Products,
      topProductsJson: JSON.stringify(compactTop4, null, 2),
      top5ProductsJson: JSON.stringify(compactTop4, null, 2)
    }
  };
});
  return __prefilterOut[0].json;
}

/**
 * Merges consecutive fragments of a single intent (e.g. "ghé thử giày" + "5h30-6h00",
 * or "áo dài" + "màu đỏ dưới 200k") while keeping distinct questions separate so
 * multi-question bursts are each answered in full.
 */
const BATCH_TYPE_HINTS = [
  'váy múa sen', 'váy sen', 'múa sen', 'bông cổ vũ', 'bông tua',
  'tứ thân', 'bà ba', 'áo dài', 'váy yếm', 'yếm', 'vest', 'hiện đại', 'váy múa', 'múa',
  'cổ trang', 'hán phục', 'việt phục', 'nhật bình', 'áo tấc', 'ngũ thân', 'giao lĩnh',
  'dân tộc', 'khơ me', 'h mông', 'ê đê', 'chăm', 'thái lan', 'hanbok', 'kimono', 'yukata',
  'sườn xám', 'cosplay', 'hóa trang', 'váy', 'đầm', 'áo khoác', 'jumpsuit', 'hầu đồng',
  'chú hề', 'noel', 'tết', 'dạ hội', 'công sở', 'thể thao', 'học sinh', 'quân phục',
  'lính', 'bộ đội', 'công an', 'bác sĩ', 'phù thủy', 'công chúa', 'hoàng tử', 'nữ hoàng',
  'outfit', 'sơ mi', 'chân váy', 'boot', 'giày', 'nón', 'mấn', 'vấn', 'quạt', 'phụ kiện',
  'đạo cụ', 'hiphop', 'kpop', 'disco', 'cổ động', 'flashmob', 'nhảy', 'biểu diễn',
  'văn nghệ', 'cô dâu', 'chú rể', 'cao bồi', 'cướp biển', 'siêu nhân', 'tây tạng', 'ấn độ',
  'âu lạc', 'mascot', 'bê tráp', 'bê lễ', 'áo gile', 'áo phao', 'maxi'
];

export function splitOrMergeBatchMessages(items = []) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length <= 1) return list.map(it => ({ ...it }));

  const normBatchText = (s) => stripDiacriticsForSearch(String(s || '')).toLowerCase().replace(/\s+/g, ' ').trim();
  const hasExternalMediaOrCustomStyle = list.some((it) => {
    const raw = String(it?.text || it?.message || '');
    const n = normBatchText(raw);
    return /https?:\/\/(?!(?:www\.)?sandoutfit\.com\b|(?:cdn|product)\.hstatic\.net\b)[^\s]+/i.test(raw) ||
      /(?:phoi\s+thu\s+giup|phoi\s+do\s+giup|phoi\s+giup|tu\s+van\s+phoi|mua\s+bai\s+nay|nhay\s+bai\s+nay|dien\s+bai\s+nay|theo\s+bai\s+nay|theo\s+clip|theo\s+video|goi\s+(?:dien\s+)?hoai|goi[^.\n]{0,25}(?:khong|ko|chang)\s+ai\s+(?:nghe|tra\s+loi|bat\s+may)|(?:khong|ko|chang)\s+ai\s+(?:nghe\s+may|bat\s+may)|co\s+that\s+su\s+la\s+ban\s+buon|ban\s+buon\s+(?:gi\s+khong|kieu\s+gi)|lam\s+an\s+kieu\s+gi)/i.test(n);
  });
  if (hasExternalMediaOrCustomStyle) {
    const first = { ...list[0] };
    first.text = list.map((it) => String(it?.text || it?.message || '').trim()).filter(Boolean).join('\n');
    return [first];
  }
  const hasPhraseWord = (hay, needle) => {
    if (!hay || !needle) return false;
    const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s|[,.;:!?/()])${esc}(?:$|\\s|[,.;:!?/()])`, 'i').test(hay);
  };

  const GENERIC_BATCH_TYPES = new Set(['vay', 'dam', 'ao', 'do', 'outfit', 'mua', 'bieu dien', 'van nghe', 'phu kien', 'dao cu']);
  const findBatchTypes = (txt) => {
    const n = normBatchText(txt);
    return BATCH_TYPE_HINTS.filter(t => hasPhraseWord(n, normBatchText(t))).map(t => normBatchText(t));
  };

  const hasIndependentIntent = (txt) => {
    const n = normBatchText(txt);
    if (!n) return false;
    const hasPolicy = /(?:dia\s+chi|o\s+dau|gio\s+mo\s+cua|may\s+gio|dong\s+cua|quy\s+dinh|dat\s+coc|the\s+chan|giat\s+ui|lam\s+rach|hoa\s+don|vat|hotline|sdt|ship\s+tinh|phi\s+ship)/i.test(n);
    const hasType = findBatchTypes(txt).length > 0;
    const hasBookingHandoff = /(?:\b\d+\s*(?:bo|cai|doi|chiec|set)\b.*(?:ngay\s*\d|mung\s*\d|\d{1,2}\/\d{1,2}|size\s+[a-z0-9]+))|(?:(?:ngay\s*\d|mung\s*\d|\d{1,2}\/\d{1,2}).*\b\d+\s*(?:bo|cai|doi|chiec|set)\b)/i.test(n);
    return hasPolicy || hasType || hasBookingHandoff;
  };

  const isPureFragment = (txt) => {
    const n = normBatchText(txt);
    if (!n) return true;
    if (/^(?:khoang|tam|luc|vao)?\s*\d{1,2}\s*(?:h|gio|:)\s*\d{0,2}(?:\s*[-–den]+\s*\d{1,2}\s*(?:h|gio|:)?\s*\d{0,2})?$/i.test(n)) return true;
    if (/^(?:mau\s+[a-z\s]+|duoi\s+\d+(?:k|tr|trieu)|tren\s+\d+(?:k|tr|trieu)|tu\s+\d+.*den\s+\d+|size\s*[smlxl0-9]+|1m\d{1,2}.*\d+\s*kg|\d+\s*kg)$/i.test(n)) return true;
    const words = n.split(/\s+/).filter(Boolean);
    return words.length <= 4 && !hasIndependentIntent(txt);
  };

  const isContinuationToPrev = (prevText, curText) => {
    const pNorm = normBatchText(prevText);
    const cNorm = normBatchText(curText);
    if (!pNorm || !cNorm) return true;
    // 1. Previous message has NO independent intent (greeting/lead-in like "alo shop oi", "ben minh co", "cho minh xem mau", "shop co do")
    if (!hasIndependentIntent(prevText)) return true;
    // 2. Previous message ends with an unfinished Vietnamese connector ("cai ma", "loai ma", "kieu", "nhung ma", "ma", "cho", "cua")
    if (/(?:^|\s)(?:cai\s+ma|loai\s+ma|kieu\s+ma|mau\s+ma|nhung\s+ma|la\s+cai|cua\s+shop|ma|loai|kieu|mau|voi|cho)$/i.test(pNorm)) {
      return true;
    }
    // 3. Previous message only mentions a generic garment word ("vay", "dam", "ao", "do") and current message is a short refinement (<=3 words) without its own question starter
    const prevTypes = findBatchTypes(prevText);
    const prevOnlyGeneric = prevTypes.length > 0 && prevTypes.every(t => GENERIC_BATCH_TYPES.has(t));
    const curWords = cNorm.split(/\s+/).filter(Boolean);
    const curHasNewQuestionStarter = /^(?:shop\s+co|ben\s+(?:minh|em|shop)\s+co|voi\s+lai|con\s+co|them\s+nua|ngoai\s+ra|cho\s+(?:minh|em)\s+(?:hoi|dat|thue))/i.test(cNorm);
    if (prevOnlyGeneric && curWords.length <= 3 && !curHasNewQuestionStarter) {
      return true;
    }
    return false;
  };

  const merged = [];
  for (const raw of list) {
    const cur = { ...raw, text: String(raw.text || raw.message || '').trim() };
    if (merged.length === 0) {
      merged.push(cur);
      continue;
    }
    const prev = merged[merged.length - 1];
    const hasSeparateMediaOrQuote = Boolean(cur.imageBase64 || cur.quoteProduct || cur.replyToMessageId);
    const prevHasType = findBatchTypes(prev.text).length > 0;
    const curIsBooking = /(?:\b\d+\s*(?:bo|cai|doi|chiec|set)\b.*(?:ngay\s*\d|mung\s*\d|\d{1,2}\/\d{1,2}|size\s+[a-z0-9]+))|(?:(?:ngay\s*\d|mung\s*\d|\d{1,2}\/\d{1,2}).*\b\d+\s*(?:bo|cai|doi|chiec|set)\b)/i.test(normBatchText(cur.text));

    // Keep separate ONLY for media/quote, product + separate booking/handoff, or 2 genuinely distinct independent intents
    if (hasSeparateMediaOrQuote || (prevHasType && curIsBooking)) {
      merged.push(cur);
    } else if (isPureFragment(cur.text) || isContinuationToPrev(prev.text, cur.text)) {
      prev.text = [prev.text, cur.text].filter(Boolean).join('\n');
    } else if (hasIndependentIntent(prev.text) && hasIndependentIntent(cur.text)) {
      merged.push(cur);
    } else {
      // Smart default: merge consecutive chat messages into 1 turn so AI replies once with full context
      prev.text = [prev.text, cur.text].filter(Boolean).join('\n');
    }
  }
  return merged;
}
