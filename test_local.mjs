import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  appendMessage,
  appendMessageTurn,
  getRecentMessages,
  upsertConversationState,
  getConversationStateAsync,
  recordHandoff,
  listHandoffs,
  listHandoffsAsync,
  updateHandoffStatus,
  listConversationsAsync,
  listMessagesAsync,
  clearMemory,
  deleteConversationAsync,
  getMemoryStatus,
  testSupabaseConnection
} from './memory_store.mjs';
import {
  VISION_PROMPT,
  checkMuteAndEcho,
  runPrefilter,
  parseAndSanitizeReply,
  mutePermanently,
  buildStaffNotice,
  buildAgentSystemPrompt,
  shortName as makeShortName,
  shortPrice as makeShortPrice,
  toFullImageUrl,
  toFullProductUrl,
  stripDiacriticsForSearch,
  splitOrMergeBatchMessages
} from './core_engine.mjs';
import { createThreadBatchQueue, createQuoteContextMap } from './batch_queue.mjs';
import { CONNECTORS, PLATFORM_LIST, getConnector, getChannelPolicy } from './connectors/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadDotEnv(fileName) {
  const p = path.join(__dirname, fileName);
  if (!fs.existsSync(p)) return {};
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    out[k] = v;
  }
  return out;
}

const localEnv = { ...loadDotEnv('.env'), ...loadDotEnv('.env.local') };
const ENV_GEMINI_KEY = String(process.env.GEMINI_API_KEY || localEnv.GEMINI_API_KEY || '').trim();
const ENV_GEMINI_MODEL = String(process.env.GEMINI_MODEL || localEnv.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const SKIP_ENV_SB = process.env.SAND_SKIP_DOTENV_SUPABASE === '1';
const ENV_SUPABASE_URL = SKIP_ENV_SB ? '' : String(process.env.SUPABASE_URL || localEnv.SUPABASE_URL || '').trim();
const ENV_SUPABASE_KEY = SKIP_ENV_SB ? '' : String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || localEnv.SUPABASE_SERVICE_ROLE_KEY || localEnv.SUPABASE_ANON_KEY || '').trim();

const PORT = Number(process.env.PORT || 3456);
const VISUAL_URL = String(process.env.VISUAL_SEARCH_URL || 'http://127.0.0.1:3457').trim();
const VISUAL_INDEX_PATH = path.join(__dirname, 'sandoutfit_visual_embeddings.npz');
const VISUAL_SCRIPT_PATH = path.join(__dirname, 'visual_search.py');
const STATE_FILE = path.join(__dirname, 'bot_state_local_test.json');
const OMNIAI_PATH = path.join(__dirname, 'sand_omniai.html');
const SKILL_PATH = path.join(__dirname, 'skill.md');
const COMPANY_PATH = path.join(__dirname, 'data_company.md');
const RAG_INDEX_PATH = path.join(__dirname, 'sandoutfit_rag_index.json');
const CLEAN_PRODUCTS_PATH = fs.existsSync(path.join(__dirname, 'data_raw', 'sandoutfit_products_clean.json'))
  ? path.join(__dirname, 'data_raw', 'sandoutfit_products_clean.json')
  : path.join(__dirname, 'sandoutfit_products_clean.json');
const COLLECTIONS_PATH = path.join(__dirname, 'collections_map.json');
const TAXONOMY_PATH = path.join(__dirname, 'rag_attributes_taxonomy.json');

let cachedArtifacts = null;
function loadKnowledgeCatalog() {
  if (cachedArtifacts) return cachedArtifacts;
  const prodPath = fs.existsSync(RAG_INDEX_PATH) ? RAG_INDEX_PATH : CLEAN_PRODUCTS_PATH;
  const ragTaxonomy = fs.existsSync(TAXONOMY_PATH) ? JSON.parse(fs.readFileSync(TAXONOMY_PATH, 'utf8')) : {};
  cachedArtifacts = {
    skillMd: fs.readFileSync(SKILL_PATH, 'utf8').trim(),
    dataCompanyMd: fs.readFileSync(COMPANY_PATH, 'utf8').trim(),
    productsList: JSON.parse(fs.readFileSync(prodPath, 'utf8')),
    collectionsMap: JSON.parse(fs.readFileSync(COLLECTIONS_PATH, 'utf8')),
    ragTaxonomy
  };
  return cachedArtifacts;
}

const staticStore = { mutedThreads: {}, queues: {}, recentBotReplies: {}, lastTopK: {}, pendingHandoff: {} };
const chatHistories = {};
const handoffLogs = [];
const simulatorMetrics = { totalTurns: 0, fastPath: 0, visualExact: 0, nonOutfitBlocked: 0, handoffs: 0 };

function generateMockAiOutput(userText, preJson, { hasUserImage, mockPhotoType, visionIsSandOutfit, visionIsOutfit } = {}) {
  const t = String(userText || '').toLowerCase();
  const isDepositOrCollateralPolicy = /(?:đặt\s+cọc\s+bao\s+nhiêu|cọc\s+bao\s+nhiêu|cọc\s+mấy\s+phần\s+trăm|quy\s+định\s+(?:đặt\s+)?cọc|thế\s+chân\s+(?:gì|như\s+thế\s+nào|bao\s+nhiêu))/i.test(t);
  const handoffPatterns = [
    /(?:còn\s+đồ|còn\s+hàng|còn\s+không|check\s+kho|tồn\s+kho|còn\s+lịch|lịch\s+trống|giữ\s+đồ|đặt\s+cọc|chốt\s+đơn)/i,
    /(?:ship\s+(?:tỉnh|đi\s+tỉnh|hà\s+nội|đà\s+nẵng|cần\s+thơ|hải\s+phòng|nha\s+trang|đà\s+lạt|vũng\s+tàu|bình\s+dương|đồng\s+nai)|giao\s+(?:tỉnh|hà\s+nội|đà\s+nẵng)|khiếu\s+nại|chiết\s+khấu|offer)/i,
    /(?:may\s+đo|đặt\s+may|mua\s+sỉ|mua\s+đứt).*?(?:1[0-9]|[2-9]\d|\d{3,})\s*(?:bộ|cái|chiếc)/i,
    /(?:1[0-9]|[2-9]\d|\d{3,})\s*(?:bộ|cái|chiếc).*?(?:may\s+đo|đặt\s+may|mua\s+sỉ|mua\s+đứt)/i
  ];
  if (!isDepositOrCollateralPolicy && handoffPatterns.some((re) => re.test(t))) {
    return 'SILENT_HANDOFF';
  }

  if (hasUserImage) {
    if (visionIsOutfit === false) {
      return 'SILENT_HANDOFF';
    }
    if (mockPhotoType === 'external' || mockPhotoType === 'non_outfit' || mockPhotoType === 'low_similarity' || (visionIsSandOutfit === false && !preJson.matchedCount)) {
      return 'SILENT_HANDOFF';
    }
    if (!preJson.matchedCount) {
      return 'SILENT_HANDOFF';
    }
  }

  const mode = preJson.queryMode;
  const cols = preJson.matchedCollections || [];
  const top4 = (preJson.top5Products || preJson.topProducts || []).slice(0, 4);

  if (mode === 'GENERAL_CATEGORY' && cols.length > 0) {
    const col = cols[0];
    const typeLabel = (preJson.detectedKeywords?.types?.[0] || col.title || 'mẫu này').toLowerCase();
    return JSON.stringify({
      message: `dạ bên mình có rất nhiều mẫu ${typeLabel} như thế này ạ. Bạn có thể xem trực tiếp trên link này nha ${col.url} hoặc nhắn thêm màu sắc/tầm giá để em lọc mẫu sát nhất nha`,
      image_urls: []
    });
  }

  if (mode === 'NO_EXACT_MATCH') {
    const browseUrl = preJson.browseUrl || preJson.parentCollectionUrl || preJson.searchUrl || '';
    const linkPart = browseUrl ? ` Bạn xem thêm toàn bộ danh mục tại ${browseUrl} hoặc` : ' Bạn';
    return JSON.stringify({
      message: `dạ hiện tại em lọc đúng tiêu chí bạn hỏi chưa thấy mẫu khớp chính xác ạ.${linkPart} nới nhẹ màu sắc/tầm giá để em tìm mẫu gần nhất gửi bạn chọn nha`,
      image_urls: []
    });
  }

  if (mode === 'RAG_TOP5' && top4.length > 0) {
    const imgs = top4.map((p) => p.full_img).filter(Boolean);
    const browseUrl = preJson.browseUrl || preJson.parentCollectionUrl || preJson.searchUrl || '';
    const header = preJson.priceRange ? `dạ mẫu bên em giá thuê từ ${preJson.priceRange} nha bạn:` : 'dạ bên em có mấy mẫu phù hợp nè bạn:';
    const lines = top4.map((p, i) => `${i + 1}. ${p.sn || makeShortName(p.n)} — ${p.gp || makeShortPrice(p)}`);
    const moreHint = preJson.hasMore ? ', hoặc nhắn "xem thêm" để xem tiếp nha' : ' nha';
    const buyNote = /\bmua\b/i.test(t) ? '\n(lưu ý mua đứt/may đo bên em nhận từ 10 bộ trở lên ạ)' : '';
    const linkTail = browseUrl ? `\nXem thêm toàn bộ mẫu tại: ${browseUrl}` : '';
    return JSON.stringify({
      message: `${header}\n${lines.join('\n')}\nưng mẫu nào nhắn số 1-${imgs.length} em gửi link chi tiết${moreHint}${buyNote}${linkTail}`,
      image_urls: imgs
    });
  }

  if (mode === 'SPECIFIC_EXACT' && top4.length > 0) {
    const p = top4[0];
    const imgs = (p.imgs && p.imgs.length ? p.imgs : (p.full_img ? [p.full_img] : [])).slice(0, 2);
    const buyNote = /\bmua\b/i.test(t) ? ' còn mua đứt bên mình nhận may đo từ 10 bộ trở lên ạ' : '';
    return JSON.stringify({
      message: `dạ mẫu ${p.sn || makeShortName(p.n)} bên em giá thuê ${p.gp || makeShortPrice(p)} nha bạn, xem chi tiết tại ${p.full_url}${buyNote}`,
      image_urls: imgs
    });
  }

  if (mode === 'SPECIFIC_EXACT' && top4.length === 0) {
    return JSON.stringify({
      message: 'dạ mã này hiện em chưa thấy trong kho trên web ạ, bạn kiểm tra lại mã hoặc gửi ảnh/tên mẫu để em tìm giúp bạn nha',
      image_urls: []
    });
  }

  const tNorm = stripDiacriticsForSearch(t);
  if (/^(?:cam on|thank|thanks|tks|da cam on|cam on shop)/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ không có chi ạ, cần tư vấn thêm mẫu đồ hay check lịch thuê bạn cứ nhắn em nha!',
      image_urls: []
    });
  }
  if (/hotline|so dien thoai|sdt|lien he|goi dien/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ hotline/zalo của Sand Outfit là 093 490 7714 ạ, shop ở 195/9 nguyễn văn thương, bình thạnh, tp.hcm (mở cửa 9h00 - 20h00 hàng ngày) nha bạn',
      image_urls: []
    });
  }
  if (/dia chi|o dau|cho nao|duong nao/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ shop ở 195/9 nguyễn văn thương, bình thạnh, tp.hcm ạ, mở cửa 9h00 - 20h00 mỗi ngày từ thứ 2 tới chủ nhật nha bạn',
      image_urls: []
    });
  }
  if (/gio mo|may gio|mo cua/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ bên em mở cửa từ 9h00 đến 20h00 hàng ngày (thứ 2 đến chủ nhật, không nghỉ trưa) nha bạn',
      image_urls: []
    });
  }
  if (/lam rach|rach do|dinh ban|hu hong|den bu|mat phu kien|mat do/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ vết bẩn thông thường bên em miễn phí giặt ủi ạ (khách không cần tự giặt). Trường hợp rách nặng hoặc hư hỏng/mất phụ kiện thì shop sẽ kiểm tra thực tế và báo phí sửa chữa/đền bù hợp lý nha bạn',
      image_urls: []
    });
  }
  if (/phu thu|tre\s*\d*\s*ngay|qua\s*han/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ thuê tiêu chuẩn 3 ngày tính theo ngày lấy ạ, từ ngày thứ 4 trở đi bên em phụ thu thêm 30%/ngày trên giá thuê nha bạn',
      image_urls: []
    });
  }
  if (/thue\s*1\s*ngay|1\s*ngay.*re\s*hon/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ giá thuê bên em tính theo gói tiêu chuẩn tối đa 3 ngày (lấy sớm 1 ngày, diễn 1 ngày, trả 1 ngày), nên thuê 1 ngày vẫn áp dụng giá gói tiêu chuẩn nha bạn',
      image_urls: []
    });
  }
  if (/doi\s*size|giat\s*ui|tu\s*giat/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ bên em hỗ trợ đổi size miễn phí và miễn phí giặt ủi luôn ạ (khách mặc xong gửi lại đồ, không cần tự giặt đâu nha)',
      image_urls: []
    });
  }
  if (/giao\s+qua|giao\s+hang|phi\s+ship|ship\s+(?:qua\s+)?(?:quan|noi\s+thanh|hcm|sai\s+gon)|grab|ahamove|noi\s+thanh|binh\s+thanh|tan\s+binh|thu\s+duc|go\s+vap|phu\s+nhuan|tan\s+phu|binh\s+tan/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ trong nội thành tp.hcm shop có giao hỏa tốc bằng grab/ahamove theo phí app thực tế nha bạn, bạn nhắn địa chỉ & mẫu để bên em đặt giao ạ',
      image_urls: []
    });
  }
  if (/vat|hoa\s+don/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ xuất hóa đơn (VAT 5%) khách cho shop xin mã số thuế công ty và email nhận hóa đơn ạ. Shop gửi hóa đơn nháp trước, bạn xác nhận rồi kế toán ký gửi email cho khách nha.',
      image_urls: []
    });
  }
  if (/thue|coc|the\s+chan|giay\s+to|bao\s+nhieu\s+ngay/i.test(tNorm)) {
    return JSON.stringify({
      message: 'dạ bên em cho thuê tối đa 3 ngày tính theo ngày lấy ạ, đặt trước cọc 50% và khi lấy thanh toán phần còn lại kèm thế chân cccd/gplx hoặc tiền mặt nha',
      image_urls: []
    });
  }

  return JSON.stringify({
    message: 'dạ sand outfit chào bạn ạ, bạn đang tìm thuê trang phục nào (loại đồ, màu sắc, tầm giá) để em lọc mẫu gửi bạn chọn nha',
    image_urls: []
  });
}

const discoveredModelsCache = new Map();
async function getAvailableFlashModels(apiKey) {
  const cached = discoveredModelsCache.get(apiKey);
  if (cached && Date.now() - cached.ts < 600000) return cached.models;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(4000)
    });
    if (r.ok) {
      const d = await r.json();
      const models = (d.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((n) => /flash|hydrogen/i.test(n) && !/tts|audio|image|robotics/i.test(n));
      if (models.length) {
        discoveredModelsCache.set(apiKey, { ts: Date.now(), models });
        return models;
      }
    }
  } catch {}
  return ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
}

async function callWithGeminiFallback(apiKey, preferredModel, callerFn) {
  let cleanModel = String(preferredModel || 'gemini-3.5-flash-lite').replace(/^models\//, '');
  let { resp, data } = await callerFn(cleanModel);
  if (resp.ok) return { resp, data, usedModel: cleanModel };

  if (resp.status === 404) {
    const discovered = await getAvailableFlashModels(apiKey);
    const fallbacks = [...new Set([
      'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash',
      ...discovered
    ])].filter((m) => m !== cleanModel);

    for (const fb of fallbacks.slice(0, 4)) {
      const r2 = await callerFn(fb);
      if (r2.resp.ok) return { resp: r2.resp, data: r2.data, usedModel: fb };
      resp = r2.resp;
      data = r2.data;
    }
  }
  return { resp, data, usedModel: cleanModel };
}

async function callGeminiVision({ apiKey, model, visionPrompt, base64, mimeType }) {
  const tryVision = async (mName) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: visionPrompt },
            { inlineData: { mimeType: mimeType || 'image/jpeg', data: base64 } }
          ]
        }],
        generationConfig: { temperature: 0.1 }
      })
    });
    const data = await resp.json();
    return { resp, data };
  };
  const { resp, data } = await callWithGeminiFallback(apiKey, model, tryVision);
  if (!resp.ok) throw new Error(data?.error?.message || `Vision HTTP ${resp.status}`);
  const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed = null;
  try { parsed = JSON.parse(cleaned); } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
  }
  return parsed || { is_sand_outfit: false, sku: '', type: '', color: '', material: '', gender: '', summary: raw };
}

async function visualRerankWithGemini({ apiKey, model, customerBase64, customerMimeType, candidates }) {
  const list = (candidates || []).slice(0, 8).filter(c => c && c.full_img);
  if (list.length <= 1) return null;

  const downloaded = await Promise.all(list.map(async (c, idx) => {
    try {
      const r = await fetch(c.full_img, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return null;
      const mimeType = (r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      const buf = Buffer.from(await r.arrayBuffer());
      return { idx: idx + 1, mimeType, base64: buf.toString('base64') };
    } catch {
      return null;
    }
  }));

  const valid = downloaded.filter(Boolean);
  if (valid.length === 0) return null;

  const parts = [
    {
      text: `Hãy so sánh ẢNH GỐC của khách với ${valid.length} ảnh ứng viên trong kho bên dưới (đánh số đúng theo nhãn #k).
Xác định xem có ảnh ứng viên nào là ĐÚNG CHÍNH XÁC bộ trang phục trong Ảnh Gốc (cùng kiểu cổ/tay áo, màu sắc, chất liệu, quần/váy, họa tiết hoặc cùng 1 bộ ảnh mẫu) hay không.
Trả về DUY NHẤT 1 JSON hợp lệ (không giải thích):
{"exact_match_index": số #k khớp chính xác nhất hoặc 0 nếu không chắc chắn 1-1, "top_similar_indices": [3 số #k giống nhất xếp giảm dần], "confidence": "high" | "medium" | "low"}`
    },
    { text: '=== ẢNH GỐC CỦA KHÁCH ===' },
    { inlineData: { mimeType: customerMimeType || 'image/jpeg', data: customerBase64 } }
  ];

  for (const item of valid) {
    parts.push({ text: `=== ẢNH ỨNG VIÊN #${item.idx} ===` });
    parts.push({ inlineData: { mimeType: item.mimeType, data: item.base64 } });
  }

  const tryMatch = async (mName) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.1 }
      })
    });
    const data = await resp.json();
    return { resp, data };
  };

  const { resp, data } = await callWithGeminiFallback(apiKey, model, tryMatch);
  if (!resp.ok) return null;

  const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed = null;
  try { parsed = JSON.parse(cleaned); } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
  }
  if (!parsed || typeof parsed !== 'object') return null;

  return {
    exact_match_index: Number(parsed.exact_match_index || 0),
    top_similar_indices: Array.isArray(parsed.top_similar_indices) ? parsed.top_similar_indices.map(Number) : [],
    confidence: String(parsed.confidence || 'low').toLowerCase()
  };
}

async function callGeminiLive({ apiKey, model, systemPrompt, history, userText }) {
  const contents = [];
  for (const h of history.slice(-12)) {
    contents.push({ role: h.role === 'model' ? 'model' : 'user', parts: [{ text: h.text }] });
  }
  contents.push({ role: 'user', parts: [{ text: userText }] });

  const tryChat = async (mName) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.3 }
      })
    });
    const data = await resp.json();
    return { resp, data };
  };
  const { resp, data, usedModel } = await callWithGeminiFallback(apiKey, model, tryChat);
  if (!resp.ok) throw new Error(data?.error?.message || `HTTP ${resp.status}`);
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new Error('Gemini trả về rỗng');
  return { text: text.trim(), usedModel };
}

function readStateSafe() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {}
  return { mutedThreads: {}, queues: {}, recentBotReplies: {}, lastTopK: {} };
}

let visualProc = null;
let visualStartupPromise = null;
async function ensureVisualService() {
  try {
    const h = await fetch(`${VISUAL_URL}/health`, { signal: AbortSignal.timeout(800) });
    if (h.ok) return true;
  } catch {}
  if (!fs.existsSync(VISUAL_INDEX_PATH) || !fs.existsSync(VISUAL_SCRIPT_PATH)) return false;
  if (visualStartupPromise) return visualStartupPromise;

  visualStartupPromise = (async () => {
    if (!visualProc || visualProc.exitCode !== null) {
      visualProc = spawn('python', [VISUAL_SCRIPT_PATH, '--serve', new URL(VISUAL_URL).port || '3457'], {
        cwd: __dirname,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      visualProc.stdout.on('data', (d) => process.stdout.write(`[VisualSearch] ${d}`));
      visualProc.stderr.on('data', (d) => {
        const s = String(d || '').trim();
        if (s && !s.includes('oneDNN custom operations') && !s.includes('RequestsDependencyWarning') && !s.includes('warnings.warn')) {
          process.stderr.write(`[VisualSearch WARN] ${s}\n`);
        }
      });
      visualProc.on('exit', () => { visualProc = null; });
      process.on('exit', () => { try { visualProc?.kill(); } catch {} });
    }
    for (let i = 0; i < 90; i++) {
      if (visualProc && visualProc.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 500));
      try {
        const h = await fetch(`${VISUAL_URL}/health`, { signal: AbortSignal.timeout(800) });
        if (h.ok) return true;
      } catch {}
    }
    return false;
  })().finally(() => { visualStartupPromise = null; });

  return visualStartupPromise;
}

async function queryVisualSearch(imageBase64, topK = 8) {
  try {
    const ok = await ensureVisualService();
    if (!ok) return null;
    const r = await fetch(`${VISUAL_URL}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64, topK }),
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

const quoteCtxMap = createQuoteContextMap(500);
const sseClients = new Map();

function createBoundedIdSet(maxSize = 2000) {
  const map = new Map();
  return {
    add(id) {
      const k = String(id || '').trim();
      if (!k) return;
      if (map.has(k)) map.delete(k);
      map.set(k, Date.now());
      while (map.size > maxSize) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    },
    has(id) {
      const k = String(id || '').trim();
      return Boolean(k && map.has(k));
    }
  };
}
const fbSentMids = createBoundedIdSet(2000);

function getFacebookRuntimeConfig() {
  const envVal = (k) => String(process.env[k] ?? localEnv[k] ?? '').trim();
  const liveRaw = envVal('SAND_FB_LIVE_SEND').toLowerCase();
  const pageAccessToken = envVal('SAND_FB_PAGE_ACCESS_TOKEN');
  const appSecret = envVal('SAND_FB_APP_SECRET');
  const verifyToken = envVal('SAND_FB_VERIFY_TOKEN');
  const pageId = envVal('SAND_FB_PAGE_ID');
  const appId = envVal('SAND_FB_APP_ID');
  const allowedPsids = envVal('SAND_FB_ALLOWED_PSIDS');
  const liveSend = (liveRaw === 'true' || liveRaw === '1') && Boolean(pageAccessToken);
  return { pageId, pageAccessToken, appSecret, verifyToken, appId, allowedPsids, liveSend };
}

function pushSseEvent(threadId, eventName, data) {
  const tid = String(threadId || '').trim();
  const clients = sseClients.get(tid);
  if (!clients || clients.size === 0) return;
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch {}
  }
}

async function handleBatchTurns(threadId, batchItems) {
  const normalized = (Array.isArray(batchItems) ? batchItems : []).map((it) => {
    const quoteHit = it?.replyToMessageId ? quoteCtxMap.lookup(it.replyToMessageId) : null;
    return {
      ...it,
      threadId: String(it.threadId || threadId || 'khach-test-1').trim(),
      quoteProduct: it.quoteProduct || quoteHit || null
    };
  });
  const tasks = splitOrMergeBatchMessages(normalized);
  const results = [];
  const fbCfg = getFacebookRuntimeConfig();
  for (const task of tasks) {
    const res = await handleTurn(task);
    results.push(res);
    if (res?.outboundMessageId && Array.isArray(res.debug?.top5Summary) && res.topProducts?.[0]) {
      quoteCtxMap.remember(res.outboundMessageId, res.topProducts[0]);
    }
    if (task.channel === 'facebook' && task._fbLiveDispatch && res?.status === 'replied' && fbCfg.liveSend) {
      try {
        const sendRes = await CONNECTORS.facebook.sendFacebookOutbound({
          recipientId: task.rawUserId || task.threadId,
          replyText: res.replyText,
          imageUrls: res.imageUrls || [],
          pageAccessToken: fbCfg.pageAccessToken,
          dryRun: false,
          sentMessageIds: fbSentMids,
          showTyping: true
        });
        res.liveDelivery = sendRes;
        if (!sendRes.ok) {
          console.error('[Facebook Live Send Error]', JSON.stringify(sendRes.errors));
        }
      } catch (err) {
        console.error('[Facebook Live Send Exception]', err?.message || err);
      }
    }
    pushSseEvent(threadId, 'turn_result', res);
  }
  pushSseEvent(threadId, 'batch_done', { threadId, count: results.length });
  return results;
}

const chatBatchQueue = createThreadBatchQueue({
  debounceMs: Number(process.env.SAND_DEBOUNCE_MS || 4500),
  drainDelayMs: 600,
  onProcessBatch: handleBatchTurns
});

async function handleTurn(payload) {
  const artifacts = loadKnowledgeCatalog();
  const channel = String(payload.channel || 'zalo_oa').trim().toLowerCase();
  const pageLabel = String(payload.pageLabel || '').trim();
  const connector = getConnector(channel);
  const channelPolicy = getChannelPolicy(channel);
  const threadId = String(payload.threadId || 'khach-test-1').trim();
  const rawUserId = String(payload.rawUserId || threadId).trim();
  const senderName = String(payload.senderName || 'Khách Test').trim();
  const rawUserText = String(payload.text || '').trim();
  const isSelf = Boolean(payload.isSelf);
  const staffThreadId = String(payload.staffThreadId ?? process.env.SAND_STAFF_GROUP_ID ?? 'STAFF_GROUP_LOCAL').trim();
  const imageBase64 = String(payload.imageBase64 || '').trim();
  const imageMimeType = String(payload.imageMimeType || 'image/jpeg').trim();
  const hasUserImage = Boolean(imageBase64 || payload.hasUserImage);
  const mockPhotoType = String(payload.mockPhotoType || 'sand_outfit');

  const requestedEngine = String(payload.engine || (payload.apiKey || ENV_GEMINI_KEY ? 'gemini' : 'mock')).toLowerCase();
  const apiKey = requestedEngine === 'gemini' ? String(payload.apiKey || ENV_GEMINI_KEY || '').trim() : '';
  const model = String(payload.model || ENV_GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

  // 0. Kiểm tra công tắc Dừng toàn bộ Bot khẩn cấp (Global Pause)
  if (!isSelf && staticStore.globalBotPaused) {
    return {
      status: 'blocked_global_pause',
      channel,
      pageLabel,
      replyText: '',
      imageUrls: [],
      topKButtons: [],
      outboundPayload: null,
      staffNotice: null,
      state: { ...readStateSafe(), globalBotPaused: true },
      debug: { gate: 'BLOCKED (Đang bật Dừng toàn bộ Bot khẩn cấp)', channel }
    };
  }

  // 1. Kiểm tra Mute & Lệnh /bot on + Chống Echo (thuần Node.js)
  const gate = checkMuteAndEcho(
    { threadId, text: rawUserText, hasUserImage, isSelf },
    { stateFile: STATE_FILE, staticStore, allowedThreads: [] }
  );

  if (!gate.allowed) {
    return {
      status: isSelf ? 'blocked_self_or_cmd' : 'blocked_muted',
      channel,
      pageLabel,
      replyText: '',
      imageUrls: [],
      topKButtons: [],
      outboundPayload: null,
      staffNotice: null,
      state: readStateSafe(),
      debug: { gate: `BLOCKED (${gate.reason})`, channel }
    };
  }

  // 2. Nếu có ảnh gửi kèm: chạy song song Gemini Vision (nếu bật) + Vector Visual Search cục bộ
  simulatorMetrics.totalTurns += 1;
  let chatInputForFlow = rawUserText;
  let visionKeywords = '';
  let visionIsOutfit = true;
  let visionImageType = 'costume';
  let visionIsSandOutfit = mockPhotoType !== 'external';
  let visionSummary = '';
  let visionResult = null;
  let visionError = '';
  let vs = null;
  let visualSearchInfo = null;

  if (imageBase64) {
    const shouldRunVs = (requestedEngine !== 'mock' || (mockPhotoType !== 'external' && mockPhotoType !== 'non_outfit' && mockPhotoType !== 'low_similarity'));
    const [visRes, vsRes] = await Promise.all([
      (requestedEngine === 'gemini' && apiKey)
        ? callGeminiVision({
            apiKey,
            model,
            visionPrompt: VISION_PROMPT,
            base64: imageBase64,
            mimeType: imageMimeType
          }).catch((err) => ({ __error: err.message }))
        : Promise.resolve(null),
      shouldRunVs ? queryVisualSearch(imageBase64, 8) : Promise.resolve(null)
    ]);

    vs = vsRes;
    if (vs && Array.isArray(vs.results) && vs.results.length > 0) {
      visualSearchInfo = {
        confidence: vs.confidence,
        is_likely_non_outfit: Boolean(vs.is_likely_non_outfit),
        ui_reason: vs.ui_reason,
        top3: vs.results.slice(0, 3).map(x => ({ sku: x.sku, n: makeShortName(x.n), gp: makeShortPrice(x), score: x.score, hamming: x.hamming }))
      };
    }

    if (requestedEngine === 'gemini' && apiKey) {
      if (visRes && !visRes.__error) {
        visionResult = visRes;
        visionIsOutfit = visRes.is_outfit !== false;
        visionImageType = String(visRes.image_type || (visionIsOutfit ? 'costume' : 'other'));
        visionIsSandOutfit = Boolean(visRes.is_sand_outfit) && visionIsOutfit;
        visionSummary = String(visRes.summary || '');
        visionKeywords = visionIsOutfit ? [visRes.sku, visRes.type, visRes.color, visRes.material, visRes.gender].filter(Boolean).join(' ').trim() : '';
        chatInputForFlow = (rawUserText ? rawUserText + '\n' : '') +
          `[Khách gửi ảnh | Trang phục: ${visionIsOutfit ? 'CÓ' : 'KHÔNG'} | Loại: ${visionImageType} | Ảnh Sand Outfit: ${visionIsSandOutfit ? 'CÓ' : 'KHÔNG'}${visRes.sku ? ' | Mã: ' + visRes.sku : ''} | Mô tả: ${visionSummary}]`;
      } else {
        visionError = visRes?.__error || 'Vision failed';
        visionResult = { error: visionError };
        visionSummary = `Lỗi Vision (${model}): ${visionError}`;
        chatInputForFlow = (rawUserText ? rawUserText + '\n' : '') + `[Khách gửi ảnh | Lỗi phân tích Vision: ${visionError}]`;
      }
    } else {
      visionIsOutfit = mockPhotoType === 'non_outfit' ? false : !vs?.is_likely_non_outfit;
      if (mockPhotoType === 'low_similarity') {
        vs = { ok: true, confidence: 'low', is_likely_non_outfit: false, results: [] };
      }
      visionSummary = visionIsOutfit
        ? (mockPhotoType === 'low_similarity'
            ? 'Ảnh trang phục độ giống với kho quá thấp (mô phỏng)'
            : (visionIsSandOutfit ? 'Ảnh mẫu studio Sand Outfit (mô phỏng)' : 'Ảnh sản phẩm bên ngoài (mô phỏng)'))
        : 'Ảnh không phải trang phục (hóa đơn / bill / giấy tờ)';
      visionResult = { is_outfit: visionIsOutfit, is_sand_outfit: visionIsSandOutfit && visionIsOutfit, summary: visionSummary };
      chatInputForFlow = (rawUserText ? rawUserText + '\n' : '') +
        `[Khách gửi ảnh | Trang phục: ${visionIsOutfit ? 'CÓ' : 'KHÔNG'} | Ảnh Sand Outfit: ${visionIsSandOutfit ? 'CÓ' : 'KHÔNG'} | Mô tả: ${visionSummary}]`;
    }
  }

  const supabaseCfg = {
    supabaseUrl: String(payload.supabaseUrl || ENV_SUPABASE_URL || '').trim(),
    supabaseKey: String(payload.supabaseKey || ENV_SUPABASE_KEY || '').trim()
  };
  const savedMemory = await getConversationStateAsync(threadId, { supabase: supabaseCfg });

  // 3. Chạy Pre-filter RAG (bao gồm Non-Outfit Gate, Smart Intake, Chọn 1-4, Xem thêm, Tương tự từ Trí nhớ, Visual Search merge)
  const preJson = runPrefilter(
    {
      threadId,
      chatInput: chatInputForFlow,
      rawUserText,
      visionKeywords,
      visionIsOutfit,
      visionImageType,
      visionIsSandOutfit,
      visionSummary,
      visualSearchRes: (visionIsOutfit && vs) ? vs : null,
      savedMemory,
      senderName,
      hasUserImage: Boolean(imageBase64),
      quoteProduct: payload.quoteProduct || (payload.replyToMessageId ? quoteCtxMap.lookup(payload.replyToMessageId) : null) || null,
      skillMd: artifacts.skillMd,
      dataCompanyMd: artifacts.dataCompanyMd,
      productsList: artifacts.productsList,
      collectionsMap: artifacts.collectionsMap,
      ragTaxonomy: artifacts.ragTaxonomy
    },
    { stateFile: STATE_FILE, staticStore }
  );

  // 4b. Đối chiếu ảnh trực tiếp (Visual Re-ranking) nếu khách gửi ảnh trang phục thật & có Gemini Key (khi Vector Search chưa chắc 100%)
  let visualMatch = null;
  if (hasUserImage && visionIsOutfit && !preJson.fastPathReply && requestedEngine === 'gemini' && apiKey) {
    const seenCand = new Set();
    const rerankPool = [];
    for (const v of (vs && !vs.is_likely_non_outfit && Array.isArray(vs.results) ? vs.results.slice(0, 4) : [])) {
      const nv = { ...v, sn: v.sn || makeShortName(v.n), gp: v.gp || makeShortPrice(v) };
      if (nv.u && !seenCand.has(nv.u)) { seenCand.add(nv.u); rerankPool.push(nv); }
    }
    for (const c of (Array.isArray(preJson.topProducts) ? preJson.topProducts : [])) {
      if (c.u && !seenCand.has(c.u) && rerankPool.length < 8) { seenCand.add(c.u); rerankPool.push(c); }
    }
    if (rerankPool.length > 0) {
      try {
        const rr = await visualRerankWithGemini({
          apiKey,
          model,
          customerBase64: imageBase64,
          customerMimeType: imageMimeType,
          candidates: rerankPool
        });
        if (rr) {
          visualMatch = rr;
          const cands = rerankPool;
          if (rr.confidence === 'high' && rr.exact_match_index >= 1 && rr.exact_match_index <= cands.length) {
            const exactItem = cands[rr.exact_match_index - 1];
            const sn = exactItem.sn || makeShortName(exactItem.n);
            const gp = exactItem.gp || makeShortPrice(exactItem);
            visualMatch.matchedProduct = `${exactItem.sku} ${sn} (${gp})`;
            preJson.queryMode = 'SPECIFIC_EXACT';
            preJson.matchedCount = 1;
            preJson.priceRange = gp;
            preJson.topProducts = [exactItem];
            preJson.top5Products = [exactItem];
            const compactExact = [{ stt: 1, sku: exactItem.sku, sn, gp, m: exactItem.m, g: exactItem.g, full_url: exactItem.full_url, full_img: exactItem.full_img }];
            preJson.topProductsJson = JSON.stringify(compactExact, null, 2);
            preJson.top5ProductsJson = JSON.stringify(compactExact, null, 2);

            const hasHandoffInText = /(?:còn\s+đồ|còn\s+hàng|còn\s+không|check\s+kho|tồn\s+kho|còn\s+lịch|lịch\s+trống|giữ\s+đồ|đặt\s+cọc|chốt\s+đơn|ship\s+tỉnh)/i.test(rawUserText);
            if (!hasHandoffInText) {
              const imgs = (exactItem.imgs && exactItem.imgs.length ? exactItem.imgs : (exactItem.full_img ? [exactItem.full_img] : [])).slice(0, 2);
              const buyNote = /\bmua\b/i.test(rawUserText) ? ' còn mua đứt bên mình nhận may đo từ 10 bộ trở lên ạ' : '';
              preJson.fastPathReply = true;
              preJson.fastPathType = 'EXACT_VISUAL_MATCH';
              preJson.fastPathOutput = JSON.stringify({
                message: `dạ mẫu ${sn} bên em giá thuê ${gp} nha bạn, xem chi tiết tại ${exactItem.full_url}${buyNote}, bạn cần thuê mấy bộ và ngày mấy lấy ạ`,
                image_urls: imgs
              });
            }
          } else if (rr.top_similar_indices.length > 0) {
            const reordered = [];
            const used = new Set();
            for (const idx1 of rr.top_similar_indices) {
              if (idx1 >= 1 && idx1 <= cands.length && !used.has(idx1 - 1)) {
                used.add(idx1 - 1);
                reordered.push(cands[idx1 - 1]);
              }
            }
            for (let i = 0; i < cands.length; i++) {
              if (!used.has(i)) reordered.push(cands[i]);
            }
            preJson.topProducts = reordered;
            preJson.top5Products = reordered.slice(0, 4);
            preJson.matchedCount = Math.max(preJson.matchedCount || 0, reordered.length);
            if (preJson.queryMode === 'GENERAL_CATEGORY' || preJson.queryMode === 'POLICY_OR_CHAT') {
              preJson.queryMode = 'RAG_TOP5';
            }
            const compactTop4 = preJson.top5Products.map((p, i) => ({
              stt: i + 1, sku: p.sku, sn: p.sn || makeShortName(p.n), gp: p.gp || makeShortPrice(p),
              m: p.m, g: p.g, full_url: p.full_url, full_img: p.full_img
            }));
            preJson.topProductsJson = JSON.stringify(compactTop4, null, 2);
            preJson.top5ProductsJson = JSON.stringify(compactTop4, null, 2);
          }
          try {
            const st = readStateSafe();
            if (!st.lastTopK || typeof st.lastTopK !== 'object') st.lastTopK = {};
            st.lastTopK[threadId] = { ts: Date.now(), items: preJson.top5Products, allItems: preJson.topProducts, offset: 0 };
            fs.writeFileSync(STATE_FILE, JSON.stringify(st), 'utf8');
          } catch {}
        }
      } catch {}
    }
  }

  // Fallback nhẹ cho nhánh Visual Search chế độ Gemini nếu không chạy qua Pre-filter merge nhưng offline/mock không có kết quả
  if (preJson.fastPathType === 'NON_OUTFIT_IMAGE' || preJson.fastPathType === 'NON_OUTFIT_IMAGE_HANDOFF') simulatorMetrics.nonOutfitBlocked += 1;
  if (preJson.fastPathType === 'VISUAL_VECTOR_EXACT') simulatorMetrics.visualExact += 1;
  if (preJson.fastPathReply) simulatorMetrics.fastPath += 1;

  // 5. Fast-Path hoặc AI (nạp lịch sử hội thoại bền vững từ SQLite / Supabase)
  const persistentHistory = await getRecentMessages(threadId, 12, { supabase: supabaseCfg });
  const history = persistentHistory.length > 0 ? persistentHistory : (chatHistories[threadId] || []);
  let aiRaw = '';
  let aiEngine = '';
  let geminiError = '';
  let resolvedModel = model;

  if (preJson.fastPathReply && preJson.fastPathOutput) {
    aiRaw = preJson.fastPathOutput;
    aiEngine = `Fast-Path (${preJson.fastPathType}) — 0 token AI`;
  } else if (requestedEngine === 'gemini' && apiKey) {
    const systemPrompt = buildAgentSystemPrompt(preJson, channelPolicy);
    try {
      const gemOut = await callGeminiLive({ apiKey, model, systemPrompt, history, userText: chatInputForFlow });
      aiRaw = gemOut.text;
      resolvedModel = gemOut.usedModel || model;
      aiEngine = resolvedModel !== model
        ? `Live Gemini (${resolvedModel}, tự chuyển từ ${model})`
        : `Live Gemini (${resolvedModel})`;
    } catch (err) {
      geminiError = err.message;
      aiRaw = generateMockAiOutput(rawUserText, preJson, { hasUserImage: Boolean(imageBase64), mockPhotoType, visionIsSandOutfit, visionIsOutfit });
      aiEngine = `Mock Fallback (Lỗi Gemini: ${err.message})`;
    }
  } else {
    aiRaw = generateMockAiOutput(rawUserText, preJson, { hasUserImage: Boolean(imageBase64), mockPhotoType, visionIsSandOutfit, visionIsOutfit });
    aiEngine = requestedEngine === 'gemini' && !apiKey
      ? 'Mock RAG (Chưa nhập Gemini Key)'
      : 'Offline RAG Engine';
  }

  history.push({ role: 'user', text: chatInputForFlow });
  history.push({ role: 'model', text: aiRaw });
  chatHistories[threadId] = history.slice(-20);

  // Sync persistent state -> SQLite & Supabase
  const latestSt = readStateSafe();
  const sessEntry = staticStore.lastTopK?.[threadId] || latestSt.lastTopK?.[threadId] || {};
  const activeAnchor = sessEntry.activeProduct || (preJson.top5Products?.[0]) || savedMemory?.activeProduct || null;
  const memBackend = getMemoryStatus(supabaseCfg).backend;

  // 6. Kiểm tra SILENT_HANDOFF
  if (aiRaw.includes('SILENT_HANDOFF')) {
    simulatorMetrics.handoffs += 1;
    mutePermanently({ threadId, senderName, chatInput: chatInputForFlow, stateFile: STATE_FILE, staticStore });
    const handoffReason = preJson.fastPathType || (aiEngine.includes('Gemini') ? 'AI_CANT_HANDLE_OR_UNHANDLED' : (preJson.queryMode || 'UNHANDLED_CASE'));
    const staffNotice = buildStaffNotice({
      threadId,
      senderName,
      chatInput: chatInputForFlow,
      channel,
      pageLabel,
      staffThreadId,
      msgType: 1,
      reason: handoffReason,
      stateFile: STATE_FILE
    });
    const sampleSum = activeAnchor ? `${activeAnchor.sku || ''} ${activeAnchor.sn || activeAnchor.n || ''} (${activeAnchor.gp || ''})`.trim() : '';
    appendMessage(threadId, 'user', chatInputForFlow, { meta: { channel, pageLabel }, supabase: supabaseCfg });
    appendMessage(threadId, 'system', 'SILENT_HANDOFF', { meta: { channel, pageLabel, reason: preJson.fastPathType || preJson.queryMode }, supabase: supabaseCfg });
    let postReplyStaffNotice = null;
  if (preJson.handoffAfterReply) {
    simulatorMetrics.handoffs += 1;
    mutePermanently({ threadId, senderName, chatInput: chatInputForFlow, stateFile: STATE_FILE, staticStore });
    postReplyStaffNotice = buildStaffNotice({
      threadId,
      senderName,
      chatInput: chatInputForFlow,
      channel,
      pageLabel,
      staffThreadId,
      msgType: 1,
      reason: preJson.handoffReason || preJson.fastPathType || 'HANDOFF_AFTER_REPLY',
      stateFile: STATE_FILE
    });
    const sampleSum = activeAnchor ? `${activeAnchor.sku || ''} ${activeAnchor.sn || activeAnchor.n || ''} (${activeAnchor.gp || ''})`.trim() : '';
    recordHandoff(threadId, {
      senderName,
      activeSku: activeAnchor?.sku || '',
      sampleSummary: sampleSum,
      customerRequest: rawUserText || '(Ảnh)',
      supabase: supabaseCfg
    });
    handoffLogs.unshift({
      ts: new Date().toISOString(),
      channel,
      threadId,
      senderName,
      text: rawUserText || '(Ảnh)',
      reason: preJson.handoffReason || preJson.fastPathType || 'HANDOFF_AFTER_REPLY'
    });
    if (handoffLogs.length > 30) handoffLogs.length = 30;
  }

  upsertConversationState(threadId, {
      senderName,
      activeSku: activeAnchor?.sku || '',
      activeProduct: activeAnchor,
      lastResults: sessEntry.allItems || savedMemory?.lastResults || [],
      pageOffset: sessEntry.offset || 0,
      queryContext: { ...(sessEntry.queryContext || {}), channel, pageLabel },
      pendingHandoff: null,
      mutedInfo: staticStore.mutedThreads?.[threadId] || { reason: 'silent_handoff' }
    }, { supabase: supabaseCfg });
    recordHandoff(threadId, {
      senderName,
      activeSku: activeAnchor?.sku || '',
      sampleSummary: sampleSum,
      customerRequest: rawUserText || '(Ảnh)',
      supabase: supabaseCfg
    });
    handoffLogs.unshift({
      ts: new Date().toISOString(),
      channel,
      threadId,
      senderName,
      text: rawUserText || '(Ảnh)',
      reason: preJson.fastPathType || preJson.queryMode || 'HANDOFF'
    });
    if (handoffLogs.length > 30) handoffLogs.length = 30;
    return {
      status: 'silent_handoff',
      channel,
      pageLabel,
      replyText: '',
      imageUrls: [],
      topKButtons: [],
      outboundPayload: null,
      staffNotice,
      state: readStateSafe(),
      debug: {
        channel,
        aiEngine,
        resolvedModel,
        memoryBackend: memBackend,
        geminiError,
        queryMode: preJson.queryMode,
        fastPathType: preJson.fastPathType || null,
        matchedCount: preJson.matchedCount,
        priceRange: preJson.priceRange,
        visionIsOutfit: imageBase64 ? visionIsOutfit : undefined,
        visionIsSandOutfit: imageBase64 ? visionIsSandOutfit : undefined,
        visionResult,
        detectedKeywords: preJson.detectedKeywords
      }
    };
  }

  // 7. Parse trả lời, áp dụng luật từng kênh (Shopee không link ngoài) & ghi nhận Echo Guard
  const reply = parseAndSanitizeReply({
    rawReply: aiRaw,
    preJson,
    threadId,
    msgType: 0,
    stateFile: STATE_FILE,
    staticStore,
    channelPolicy
  });
  const replyImgs = reply.image_urls || [];
  const outboundPayload = connector
    ? connector.formatOutbound(reply.replyText, replyImgs, {
        rawUserId,
        conversationId: payload.conversationId || rawUserId
      })
    : null;

  // Save persistent user + model turns in deterministic order & active conversation context into SQLite / Supabase
  const storedUserText = imageBase64
    ? (rawUserText ? `${rawUserText}\n📷 [Ảnh khách gửi]` : '📷 [Ảnh khách gửi]')
    : (rawUserText || chatInputForFlow);
  appendMessageTurn(threadId, storedUserText, reply.replyText, {
    modelImages: replyImgs,
    meta: { channel, pageLabel, queryMode: preJson.queryMode, fastPathType: preJson.fastPathType || null },
    supabase: supabaseCfg
  });
  let postReplyStaffNotice = null;
  if (preJson.handoffAfterReply) {
    simulatorMetrics.handoffs += 1;
    mutePermanently({ threadId, senderName, chatInput: chatInputForFlow, stateFile: STATE_FILE, staticStore });
    postReplyStaffNotice = buildStaffNotice({
      threadId,
      senderName,
      chatInput: chatInputForFlow,
      channel,
      pageLabel,
      staffThreadId,
      msgType: 1,
      reason: preJson.handoffReason || preJson.fastPathType || 'HANDOFF_AFTER_REPLY',
      stateFile: STATE_FILE
    });
    const sampleSum = activeAnchor ? `${activeAnchor.sku || ''} ${activeAnchor.sn || activeAnchor.n || ''} (${activeAnchor.gp || ''})`.trim() : '';
    recordHandoff(threadId, {
      senderName,
      activeSku: activeAnchor?.sku || '',
      sampleSummary: sampleSum,
      customerRequest: rawUserText || '(Ảnh)',
      supabase: supabaseCfg
    });
    handoffLogs.unshift({
      ts: new Date().toISOString(),
      channel,
      threadId,
      senderName,
      text: rawUserText || '(Ảnh)',
      reason: preJson.handoffReason || preJson.fastPathType || 'HANDOFF_AFTER_REPLY'
    });
    if (handoffLogs.length > 30) handoffLogs.length = 30;
  }

  upsertConversationState(threadId, {
    senderName,
    activeSku: activeAnchor?.sku || '',
    activeProduct: activeAnchor,
    lastResults: (sessEntry.allItems || preJson.topProducts || savedMemory?.lastResults || []).slice(0, 40),
    pageOffset: sessEntry.offset || 0,
    queryContext: {
      ...(sessEntry.queryContext || {}),
      channel,
      pageLabel,
      browseUrl: sessEntry.browseUrl || preJson.browseUrl || '',
      priceRange: sessEntry.priceRange || preJson.priceRange || ''
    },
    pendingHandoff: staticStore.pendingHandoff?.[threadId] || null,
    mutedInfo: staticStore.mutedThreads?.[threadId] || null
  }, { supabase: supabaseCfg });

  const showPickButtons = preJson.queryMode === 'RAG_TOP5' && (!preJson.fastPathReply || preJson.fastPathType === 'PAGINATION_NEXT' || preJson.fastPathType === 'SIMILAR_FROM_MEMORY' || preJson.fastPathType === 'ACCESSORY_CROSS_SELL');
  const topKButtons = showPickButtons
    ? [
        ...(preJson.top5Products || []).slice(0, 4).map((p, idx) => ({
          num: idx + 1,
          text: String(idx + 1),
          label: `Chọn ${idx + 1}: ${(p.sn || makeShortName(p.n, 24))} (${p.gp || makeShortPrice(p)})`
        })),
        ...(preJson.hasMore ? [{ num: 'next', text: 'xem thêm', label: 'Xem thêm mẫu khác →' }] : [])
      ]
    : [];

  const outboundMessageId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const topProducts = (preJson.top5Products || preJson.topProducts || []).slice(0, 4).map((p) => ({
    sku: p.sku || '',
    n: p.n || '',
    sn: p.sn || makeShortName(p.n),
    gp: p.gp || makeShortPrice(p),
    full_url: p.full_url || toFullProductUrl(p.u),
    full_img: p.full_img || ''
  }));
  if (topProducts.length > 0) {
    quoteCtxMap.remember(outboundMessageId, topProducts[0]);
  }

  return {
    status: 'replied',
    outboundMessageId,
    topProducts,
    channel,
    pageLabel,
    replyText: reply.replyText,
    imageUrls: replyImgs,
    topKButtons,
    quickActions: reply.quickActions || [],
    outboundPayload,
    handoffAfterReply: Boolean(postReplyStaffNotice),
    staffNotice: postReplyStaffNotice,
    state: readStateSafe(),
    debug: {
      channel,
      channelPolicy,
      aiEngine,
      resolvedModel,
      memoryBackend: memBackend,
      activeMemory: preJson.activeMemorySummary || (activeAnchor ? `${activeAnchor.sku || ''} ${activeAnchor.sn || activeAnchor.n}` : null),
      geminiError,
      queryMode: preJson.queryMode,
      fastPathType: preJson.fastPathType || null,
      matchedCount: preJson.matchedCount,
      hasMore: Boolean(preJson.hasMore),
      priceRange: preJson.priceRange,
      parentCollectionUrl: preJson.parentCollectionUrl,
      searchUrl: preJson.searchUrl,
      browseUrl: preJson.browseUrl,
      detectedKeywords: preJson.detectedKeywords,
      visionResult,
      visualSearchInfo: visualSearchInfo || undefined,
      visualMatch: visualMatch || undefined,
      visionError: visionError || undefined,
      matchedCollections: preJson.matchedCollections,
      top5Summary: (preJson.top5Products || []).map((p, i) => `${i + 1}. ${p.sn || makeShortName(p.n)} [${p.gp || makeShortPrice(p)}]`)
    }
  };
}

function clearLocalThreadRuntime(threadId) {
  if (!threadId) return;
  delete staticStore.mutedThreads[threadId];
  delete staticStore.queues[threadId];
  delete staticStore.recentBotReplies[threadId];
  delete staticStore.lastTopK[threadId];
  delete staticStore.pendingHandoff[threadId];
  delete chatHistories[threadId];
  const st = readStateSafe();
  if (st.mutedThreads) delete st.mutedThreads[threadId];
  if (st.queues) delete st.queues[threadId];
  if (st.recentBotReplies) delete st.recentBotReplies[threadId];
  if (st.lastTopK) delete st.lastTopK[threadId];
  if (st.pendingHandoff) delete st.pendingHandoff[threadId];
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(st), 'utf8'); } catch {}
}

function resetState(threadId) {
  clearMemory(threadId || '');
  if (!threadId) {
    try { if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE); } catch {}
    staticStore.mutedThreads = {};
    staticStore.queues = {};
    staticStore.recentBotReplies = {};
    staticStore.lastTopK = {};
    staticStore.pendingHandoff = {};
    for (const k of Object.keys(chatHistories)) delete chatHistories[k];
    handoffLogs.length = 0;
    return;
  }
  clearLocalThreadRuntime(threadId);
}

function getRequestSupabaseCfg(req) {
  const supabaseUrl = String(req.headers?.['x-supabase-url'] || ENV_SUPABASE_URL || '').trim();
  const supabaseKey = String(req.headers?.['x-supabase-key'] || ENV_SUPABASE_KEY || '').trim();
  return { supabaseUrl, supabaseKey };
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = reqUrl.pathname;
  const reqSupabase = getRequestSupabaseCfg(req);

  if (req.method === 'GET' && pathname === '/assets/tra_do_luu_y.jpg') {
    const imgPath = path.join(__dirname, 'assets', 'tra_do_luu_y.jpg');
    if (fs.existsSync(imgPath)) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
      res.end(fs.readFileSync(imgPath));
      return;
    }
  }
  if (req.method === 'GET' && pathname === '/zalo_simulator.html') {
    res.writeHead(302, { Location: '/sand_omniai.html' });
    res.end();
    return;
  }
  if (req.method === 'GET' && (pathname === '/' || pathname === '/sand_omniai.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(OMNIAI_PATH, 'utf8'));
    return;
  }
  if (req.method === 'POST' && pathname === '/api/bot/control') {
    try {
      const raw = await readRawBody(req);
      const parsed = JSON.parse(raw || '{}');
      const action = String(parsed.action || '').trim().toLowerCase();
      const tid = String(parsed.threadId || '').trim();
      if (action === 'pause_all') {
        staticStore.globalBotPaused = true;
      } else if (action === 'resume_all') {
        staticStore.globalBotPaused = false;
      } else if (action === 'mute_thread' && tid) {
        checkMuteAndEcho({ threadId: tid, text: '/bot off', isSelf: true }, { stateFile: STATE_FILE, staticStore });
      } else if (action === 'unmute_thread' && tid) {
        checkMuteAndEcho({ threadId: tid, text: '/bot on', isSelf: true }, { stateFile: STATE_FILE, staticStore });
      } else {
        sendJson(res, 400, { ok: false, error: 'Action không hợp lệ (pause_all | resume_all | mute_thread | unmute_thread).' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        action,
        threadId: tid || null,
        globalBotPaused: Boolean(staticStore.globalBotPaused),
        state: readStateSafe()
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }
  if (req.method === 'GET' && pathname === '/api/info') {
    const artifacts = loadKnowledgeCatalog();
    const memInfo = getMemoryStatus(reqSupabase);
    sendJson(res, 200, {
      productsCount: artifacts.productsList.length,
      collectionsCount: artifacts.collectionsMap.length,
      hasEnvGeminiKey: Boolean(ENV_GEMINI_KEY),
      hasEnvSupabase: Boolean(reqSupabase.supabaseUrl && reqSupabase.supabaseKey),
      memory: memInfo,
      defaultModel: ENV_GEMINI_MODEL,
      architecture: 'Sand OmniAI (Pure Node.js, Zero n8n)',
      noN8n: true,
      globalBotPaused: Boolean(staticStore.globalBotPaused),
      simulatorOnly: true,
      channelsCount: PLATFORM_LIST.length,
      metrics: simulatorMetrics,
      handoffLogs: listHandoffs(15)
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/health') {
    const artifacts = loadKnowledgeCatalog();
    const memInfo = getMemoryStatus(reqSupabase);
    let vsOk = false;
    let vsCount = 0;
    try {
      const r = await fetch(`${VISUAL_URL}/health`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) {
        const d = await r.json();
        vsOk = Boolean(d?.ok);
        vsCount = Number(d?.count || d?.products || 0);
      }
    } catch {}
    sendJson(res, 200, {
      ok: true,
      port: PORT,
      noN8n: true,
      channelsCount: PLATFORM_LIST.length,
      uptimeSec: Math.round(process.uptime()),
      visualSearch: { url: VISUAL_URL, ok: vsOk, indexedCount: vsCount },
      memory: {
        backend: memInfo.backend,
        storedMessages: memInfo.storedMessages,
        storedHandoffs: memInfo.storedHandoffs,
        handoffs: memInfo.storedHandoffs,
        supabaseSync: memInfo.supabaseSync
      },
      catalog: { productsCount: artifacts.productsList.length, collectionsCount: artifacts.collectionsMap.length },
      facebook: (() => {
        const fb = getFacebookRuntimeConfig();
        return {
          configured: Boolean(fb.pageAccessToken && fb.appSecret && fb.verifyToken),
          liveSend: fb.liveSend,
          hasWhitelist: Boolean(fb.allowedPsids)
        };
      })(),
      metrics: simulatorMetrics
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/channels') {
    const hostHdr = req.headers.host || `127.0.0.1:${PORT}`;
    const baseUrl = `http://${hostHdr}`;
    const channels = PLATFORM_LIST.map((m) => ({
      ...m,
      webhookUrl: `${baseUrl}${m.webhookPath}`
    }));
    sendJson(res, 200, {
      ok: true,
      simulatorOnly: true,
      noN8n: true,
      baseUrl,
      channels,
      websiteEmbedSnippet: CONNECTORS.website.buildEmbedSnippet(baseUrl)
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/channels/validate') {
    try {
      const raw = await readRawBody(req);
      const parsed = JSON.parse(raw || '{}');
      const connector = getConnector(parsed.channel);
      if (!connector) {
        sendJson(res, 404, { ok: false, error: `Không tìm thấy connector cho kênh: ${parsed.channel}` });
        return;
      }
      const validation = connector.validateConfig(parsed.config || {});
      if (parsed.channel === 'zalo_oa' && parsed.testRefresh && validation.ok) {
        validation.oauthRefreshCheck = await connector.refreshZaloOaToken({
          appId: parsed.config?.appId,
          appSecret: parsed.config?.appSecret,
          refreshToken: parsed.config?.refreshToken,
          dryRun: true
        });
      }
      if (parsed.channel === 'facebook' && parsed.testLiveToken && validation.ok) {
        validation.liveTokenCheck = await connector.verifyFacebookTokenLive({
          pageAccessToken: parsed.config?.pageAccessToken,
          pageId: parsed.config?.pageId
        });
      }
      sendJson(res, 200, validation);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }
  if (req.method === 'POST' && pathname === '/api/channels/simulate') {
    try {
      const raw = await readRawBody(req);
      const parsed = JSON.parse(raw || '{}');
      const channel = String(parsed.channel || 'zalo_oa').trim().toLowerCase();
      const connector = getConnector(channel);
      if (!connector) {
        sendJson(res, 404, { ok: false, error: `Kênh không hợp lệ: ${channel}` });
        return;
      }
      const incomingPayload = connector.buildSimulatedWebhookPayload({
        threadId: parsed.threadId,
        senderName: parsed.senderName,
        text: parsed.text,
        isStaffEcho: Boolean(parsed.isStaffEcho)
      });
      const normalizedEvent = connector.parseIncoming(incomingPayload);
      const turnResult = await handleTurn({
        ...normalizedEvent,
        channel,
        pageLabel: String(parsed.pageLabel || connector.meta.name),
        engine: parsed.engine || 'mock',
        apiKey: parsed.apiKey,
        model: parsed.model,
        supabaseUrl: parsed.supabaseUrl,
        supabaseKey: parsed.supabaseKey
      });
      sendJson(res, 200, {
        ok: true,
        channel,
        incomingPayload,
        normalizedEvent,
        turnResult,
        outboundPayload: turnResult.outboundPayload || null
      });
    } catch (err) {
      const status = err instanceof SyntaxError || err.message === 'Payload too large' ? 400 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }
  if (pathname === '/webhook/facebook') {
    const fbCfg = getFacebookRuntimeConfig();
    if (req.method === 'GET') {
      const query = Object.fromEntries(reqUrl.searchParams.entries());
      const ver = CONNECTORS.facebook.verifyWebhook({
        method: 'GET',
        query,
        config: { verifyToken: fbCfg.verifyToken }
      });
      res.writeHead(ver.status || (ver.ok ? 200 : 403), { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(ver.ok ? ver.challenge : 'Forbidden');
      return;
    }
    if (req.method === 'POST') {
      try {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || '{}');
        const ver = CONNECTORS.facebook.verifyWebhook({
          method: 'POST',
          headers: req.headers,
          rawBody: raw,
          config: { appSecret: fbCfg.appSecret }
        });
        if (!ver.ok) {
          sendJson(res, ver.status || 401, { ok: false, error: ver.reason });
          return;
        }
        const events = CONNECTORS.facebook.parseIncomingBatch(body, {
          ownAppId: fbCfg.appId,
          sentMessageIds: fbSentMids
        });
        const actionable = events.filter((ev) => !ev.isNonMessageEvent && !ev.ignoreAsBotSelfEcho);
        if (actionable.length === 0) {
          const reason = events.some((ev) => ev.ignoreAsBotSelfEcho) ? 'bot_self_echo_ignored' : 'non_message_event';
          sendJson(res, 200, { ok: true, ignored: true, reason, channel: 'facebook' });
          return;
        }

        // Live production mode: ACK 200 immediately (<5s Meta requirement), then debounce & send via Graph API
        if (fbCfg.liveSend) {
          sendJson(res, 200, { ok: true, accepted: true, channel: 'facebook', count: actionable.length });
          (async () => {
            for (const ev of actionable) {
              if (ev.isSelf) {
                await handleTurn({ ...ev, channel: 'facebook', pageLabel: 'Facebook Messenger' }).catch((e) => {
                  console.error('[Facebook Staff Echo Error]', e?.message || e);
                });
                continue;
              }
              if (!CONNECTORS.facebook.isPsidAllowed(ev.rawUserId, fbCfg.allowedPsids)) {
                console.log(`[Facebook Whitelist] Skipped PSID ${ev.rawUserId} (not in SAND_FB_ALLOWED_PSIDS)`);
                continue;
              }
              let imageBase64 = '';
              let imageMimeType = 'image/jpeg';
              if (ev.hasUserImage && ev.imageUrl) {
                const dl = await CONNECTORS.facebook.downloadFacebookImage(ev.imageUrl);
                if (dl.ok) {
                  imageBase64 = dl.base64;
                  imageMimeType = dl.mimeType;
                }
              }
              chatBatchQueue.enqueue(ev.threadId, {
                ...ev,
                channel: 'facebook',
                pageLabel: 'Facebook Messenger',
                imageBase64,
                imageMimeType,
                _fbLiveDispatch: true
              });
            }
          })().catch((e) => console.error('[Facebook Async Worker Error]', e?.message || e));
          return;
        }

        // Safe Dry-Run / Simulator mode: process synchronously & return full payload without calling Graph API
        const firstEvent = actionable[0];
        let imageBase64 = '';
        let imageMimeType = 'image/jpeg';
        if (firstEvent.hasUserImage && firstEvent.imageUrl && body._downloadImage) {
          const dl = await CONNECTORS.facebook.downloadFacebookImage(firstEvent.imageUrl);
          if (dl.ok) { imageBase64 = dl.base64; imageMimeType = dl.mimeType; }
        }
        const turnResult = await handleTurn({
          ...firstEvent,
          channel: 'facebook',
          pageLabel: 'Facebook Messenger Webhook',
          imageBase64,
          imageMimeType
        });
        sendJson(res, 200, {
          ok: true,
          channel: 'facebook',
          dryRun: true,
          batchCount: actionable.length,
          normalizedEvent: firstEvent,
          turnResult,
          outboundPayload: turnResult.outboundPayload
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }
  }
  if (req.method === 'POST' && pathname === '/webhook/zalo-oa') {
    try {
      const raw = await readRawBody(req);
      const body = JSON.parse(raw || '{}');
      const ver = CONNECTORS.zalo_oa.verifyWebhook({
        headers: req.headers,
        rawBody: raw,
        body,
        config: {
          appId: process.env.SAND_ZOA_APP_ID || body.app_id || '',
          oaSecretKey: process.env.SAND_ZOA_SECRET_KEY || ''
        }
      });
      if (!ver.ok) {
        sendJson(res, ver.status || 401, { ok: false, error: ver.reason });
        return;
      }
      // Zalo OA requires HTTP 200 OK within <2s: acknowledge immediately then debounce/queue by threadId.
      const normalizedEvent = CONNECTORS.zalo_oa.parseIncoming(body);
      sendJson(res, 200, {
        ok: true,
        accepted: true,
        channel: 'zalo_oa',
        eventName: normalizedEvent.eventName,
        threadId: normalizedEvent.threadId,
        isSelf: normalizedEvent.isSelf
      });
      if (normalizedEvent.isSelf) {
        handleTurn({ ...normalizedEvent, channel: 'zalo_oa', pageLabel: 'Zalo OA Webhook' }).catch((err) => {
          console.error('[ZaloOA Async Error]', err?.message || err);
        });
      } else {
        chatBatchQueue.enqueue(normalizedEvent.threadId, {
          ...normalizedEvent,
          channel: 'zalo_oa',
          pageLabel: 'Zalo OA Webhook'
        });
      }
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }
  if (req.method === 'POST' && (pathname === '/webhook/zalo-personal' || pathname === '/webhook/tiktok' || pathname === '/webhook/shopee')) {
    const channelId = pathname === '/webhook/zalo-personal' ? 'zalo_personal' : pathname.replace('/webhook/', '');
    const connector = getConnector(channelId);
    try {
      const raw = await readRawBody(req);
      const body = JSON.parse(raw || '{}');
      if (channelId === 'shopee') {
        const hostHdr = req.headers.host || `127.0.0.1:${PORT}`;
        const proto = req.headers['x-forwarded-proto'] || 'http';
        const ver = CONNECTORS.shopee.verifyWebhook({
          url: `${proto}://${hostHdr}${pathname}`,
          headers: req.headers,
          rawBody: raw,
          config: { partnerKey: process.env.SAND_SHOPEE_PARTNER_KEY || '' }
        });
        if (!ver.ok) {
          sendJson(res, ver.status || 401, { ok: false, error: ver.reason });
          return;
        }
      }
      const normalizedEvent = connector.parseIncoming(body);
      const turnResult = await handleTurn({
        ...normalizedEvent,
        channel: channelId,
        pageLabel: connector.meta.name,
        engine: body.engine || 'mock'
      });
      sendJson(res, 200, { ok: true, channel: channelId, normalizedEvent, turnResult, outboundPayload: turnResult.outboundPayload });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }
  if (pathname === '/api/v1/chat') {
    const allowedOrigin = String(process.env.SAND_WIDGET_ALLOWED_ORIGIN || '*').trim();
    const corsHeaders = {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key'
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (req.method === 'POST') {
      try {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || '{}');
        const normalizedEvent = CONNECTORS.website.parseIncoming(body);
        const turnResult = await handleTurn({
          ...normalizedEvent,
          channel: 'website',
          pageLabel: 'Website sandoutfit.com',
          engine: body.engine || 'mock',
          apiKey: body.apiKey,
          model: body.model,
          imageBase64: body.imageBase64,
          imageMimeType: body.imageMimeType
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: true, channel: 'website', ...turnResult }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }
  }
  if (req.method === 'GET' && pathname === '/api/handoffs') {
    const limit = Math.min(Math.max(Number(reqUrl.searchParams.get('limit') || 30), 1), 100);
    const rows = await listHandoffsAsync(limit, { supabase: reqSupabase });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, items: rows }));
    return;
  }
  if (req.method === 'GET' && pathname === '/api/conversations') {
    const limit = Math.min(Math.max(Number(reqUrl.searchParams.get('limit') || 30), 1), 100);
    const rows = await listConversationsAsync(limit, { supabase: reqSupabase });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, source: reqSupabase.supabaseUrl && reqSupabase.supabaseKey ? 'supabase' : 'sqlite', items: rows }));
    return;
  }
  if (req.method === 'GET' && pathname === '/api/messages') {
    const tid = String(reqUrl.searchParams.get('threadId') || '').trim();
    const limit = Math.min(Math.max(Number(reqUrl.searchParams.get('limit') || 60), 1), 200);
    const rows = await listMessagesAsync(tid, limit, { supabase: reqSupabase });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, threadId: tid, items: rows }));
    return;
  }
  if (req.method === 'POST' && pathname === '/api/handoffs/update') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const upd = await updateHandoffStatus(parsed.id, {
          status: parsed.status,
          staffNote: parsed.staffNote,
          resolvedBy: parsed.resolvedBy,
          supabase: {
            supabaseUrl: parsed.supabaseUrl || ENV_SUPABASE_URL,
            supabaseKey: parsed.supabaseKey || ENV_SUPABASE_KEY
          }
        });
        res.writeHead(upd.ok ? 200 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(upd));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/catalog') {
    const artifacts = loadKnowledgeCatalog();
    const q = String(reqUrl.searchParams.get('q') || '').trim();
    const qNorm = stripDiacriticsForSearch(q);
    const categoryFilter = String(reqUrl.searchParams.get('category') || '').trim();
    const catNorm = stripDiacriticsForSearch(categoryFilter);
    const maxPrice = Number(reqUrl.searchParams.get('maxPrice') || 0);
    const limit = Math.min(Math.max(Number(reqUrl.searchParams.get('limit') || 24), 1), 60);
    const offset = Math.max(Number(reqUrl.searchParams.get('offset') || 0), 0);

    const catCounts = {};
    for (const p of artifacts.productsList) {
      const c = String(p.c || '').trim();
      if (c) catCounts[c] = (catCounts[c] || 0) + 1;
    }
    const categories = Object.entries(catCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));

    const filtered = artifacts.productsList.filter((p) => {
      if (catNorm && !stripDiacriticsForSearch(p.c || '').includes(catNorm)) return false;
      if (maxPrice > 0) {
        const effPrice = (typeof p.p === 'number' && p.p > 0) ? p.p : (Number(p.buy) || 0);
        if (effPrice <= 0 || effPrice > maxPrice) return false;
      }
      if (qNorm) {
        const hay = stripDiacriticsForSearch(`${p.sku || ''} ${p.n || ''} ${p.c || ''} ${p.m || ''} ${p.t || ''}`);
        const words = qNorm.split(/\s+/).filter(Boolean);
        for (const w of words) {
          if (!hay.includes(w)) return false;
        }
      }
      return true;
    });

    const slice = filtered.slice(offset, offset + limit).map((p) => ({
      id: p.id || '',
      sku: p.sku || '',
      name: p.n || '',
      shortName: makeShortName(p.n, 50),
      category: p.c || '',
      color: p.m || '',
      rentPrice: Number(p.p || 0),
      setPrice: Number(p.p_max || 0),
      buyPrice: Number(p.buy || 0),
      shortPrice: makeShortPrice(p),
      avail: p.avail !== false,
      imageUrl: toFullImageUrl(Array.isArray(p.imgs) ? p.imgs[0] : ''),
      productUrl: toFullProductUrl(p.u)
    }));

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ total: filtered.length, offset, limit, categories, items: slice }));
    return;
  }
  if (req.method === 'GET' && pathname === '/api/export-logs') {
    const memInfo = getMemoryStatus({ supabaseUrl: ENV_SUPABASE_URL, supabaseKey: ENV_SUPABASE_KEY });
    const safeSessions = Object.entries(chatHistories).map(([tid, msgs]) => ({
      threadId: tid,
      muted: Boolean(staticStore.mutedThreads?.[tid]),
      messages: Array.isArray(msgs) ? msgs.map((m) => ({
        role: m.role,
        text: String(m.text || '').slice(0, 1500)
      })) : []
    }));
    const payload = {
      exportedAt: new Date().toISOString(),
      simulatorPort: PORT,
      metrics: simulatorMetrics,
      memory: { backend: memInfo.backend, storedMessages: memInfo.storedMessages, handoffs: memInfo.storedHandoffs, supabaseSync: memInfo.supabaseSync },
      sessions: safeSessions,
      handoffLogs: listHandoffs(50)
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sandoutfit_qa_logs.json"'
    });
    res.end(JSON.stringify(payload, null, 2));
    return;
  }
  if (req.method === 'POST' && pathname === '/api/supabase/test') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch {}
      const testRes = await testSupabaseConnection({
        supabaseUrl: parsed.supabaseUrl || ENV_SUPABASE_URL,
        supabaseKey: parsed.supabaseKey || ENV_SUPABASE_KEY
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(testRes));
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/reset') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch {}
      resetState(String(parsed.threadId || '').trim());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/sessions/delete') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const rawTargets = Array.isArray(parsed.threadIds)
          ? parsed.threadIds
          : (parsed.threadId ? [parsed.threadId] : []);
        const targets = Array.from(new Set(rawTargets.map((t) => String(t || '').trim()).filter(Boolean)));
        if (targets.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Cần truyền ít nhất 1 threadId hợp lệ.' }));
          return;
        }
        if (targets.length > 50) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Tối đa xóa 50 phiên mỗi lần.' }));
          return;
        }

        const includeRemote = Boolean(parsed.includeRemote);
        const hdrCfg = getRequestSupabaseCfg(req);
        const sbCfg = {
          supabaseUrl: String(parsed.supabaseUrl || hdrCfg.supabaseUrl || '').trim(),
          supabaseKey: String(parsed.supabaseKey || hdrCfg.supabaseKey || '').trim()
        };

        const deleted = [];
        let deletedRemoteCount = 0;
        const errors = [];
        for (const tid of targets) {
          clearLocalThreadRuntime(tid);
          const r = await deleteConversationAsync(tid, { includeRemote, supabase: sbCfg });
          if (r.deletedLocal || r.ok) deleted.push(tid);
          if (r.deletedRemote) deletedRemoteCount += 1;
          if (!r.ok && r.error) errors.push({ threadId: tid, error: r.error });
        }

        const status = (includeRemote && deletedRemoteCount === 0 && errors.length === targets.length) ? 502 : 200;
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: errors.length === 0, deleted, deletedRemoteCount, errors }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/chat/stream') {
    const tid = String(reqUrl.searchParams.get('threadId') || '').trim();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive'
    });
    res.write('event: connected\ndata: {"ok":true}\n\n');
    const set = sseClients.get(tid) || new Set();
    set.add(res);
    sseClients.set(tid, set);
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
    req.on('close', () => {
      clearInterval(hb);
      set.delete(res);
      if (set.size === 0) sseClients.delete(tid);
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/chat/enqueue') {
    try {
      const body = await readRawBody(req);
      const payload = JSON.parse(body || '{}');
      const tid = String(payload.threadId || 'khach-test-1').trim();
      const qInfo = chatBatchQueue.enqueue(tid, payload, {
        debounceMs: payload.debounceMs !== undefined ? Number(payload.debounceMs) : undefined
      });
      pushSseEvent(tid, 'batch_queued', qInfo);
      sendJson(res, 202, { ok: true, ...qInfo });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }
  if (req.method === 'POST' && pathname === '/api/chat/flush') {
    try {
      const body = await readRawBody(req);
      const payload = JSON.parse(body || '{}');
      const tid = String(payload.threadId || 'khach-test-1').trim();
      const results = await chatBatchQueue.flushNow(tid);
      sendJson(res, 200, { ok: true, threadId: tid, results: results || [] });
    } catch (err) {
      const status = err instanceof SyntaxError || err.message === 'Payload too large' ? 400 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }
  if (req.method === 'POST' && pathname === '/api/chat') {
    try {
      const body = await readRawBody(req);
      const payload = JSON.parse(body || '{}');
      if (Array.isArray(payload.messages) && payload.messages.length > 0) {
        const tid = String(payload.threadId || 'khach-test-1').trim();
        const batchItems = payload.messages.map((m) => (typeof m === 'string' ? { ...payload, text: m } : { ...payload, ...m }));
        const results = await handleBatchTurns(tid, batchItems);
        sendJson(res, 200, { ok: true, threadId: tid, batchCount: results.length, results });
        return;
      }
      const result = await handleTurn(payload);
      sendJson(res, 200, result);
    } catch (err) {
      const status = err instanceof SyntaxError || err.message === 'Payload too large' ? 400 : 500;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Sand OmniAI Hub Simulator (Pure Node.js, Zero n8n) dang chay cuc bo tai: http://127.0.0.1:${PORT}`);
  if (PORT === 3456) {
    ensureVisualService().then((ok) => {
      if (ok) console.log(`Visual Search Engine (5.510 anh) da san sang tai ${VISUAL_URL}`);
    });
  }
});
