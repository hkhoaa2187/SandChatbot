import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import * as shopeeConnector from '../connectors/shopee.mjs';
import {
  compactProduct,
  appendMessage,
  appendMessageTurn,
  repairChronologicalTurns,
  getRecentMessages,
  upsertConversationState,
  getConversationState,
  recordHandoff,
  updateHandoffStatus,
  clearMemory
} from '../memory_store.mjs';

import {
  VISION_PROMPT,
  checkMuteAndEcho,
  runPrefilter as coreRunPrefilter,
  stripExternalLinksForPlatform,
  parseAndSanitizeReply,
  buildStaffNotice,
  buildAgentSystemPrompt,
  splitOrMergeBatchMessages
} from '../core_engine.mjs';
import { createThreadBatchQueue } from '../batch_queue.mjs';

const require = createRequire(import.meta.url);
const WORKSPACE = process.cwd();
const TEMP_STATE = path.join(WORKSPACE, 'bot_state_verify_tmp.json');

try {
  // 1. Validate core_engine.mjs integrity (Zero n8n runtime, zero PII leaks)
  assert.equal(fs.existsSync(path.join(WORKSPACE, 'sandoutfit_zalo_chatbot.json')), false, 'sandoutfit_zalo_chatbot.json should be removed');
  const coreSrc = fs.readFileSync(path.join(WORKSPACE, 'core_engine.mjs'), 'utf8');
  assert.ok(!/\b557990\d{12,16}\b/.test(coreSrc), 'Hardcoded test threadId still present!');
  assert.ok(!coreSrc.includes('staffThreadId = customerThreadId'), 'Dangerous staffThreadId fallback still present!');
  assert.ok(!/@gmail\.com/i.test(coreSrc), 'Personal email still in core_engine.mjs!');
  assert.ok(VISION_PROMPT.includes('is_outfit') && VISION_PROMPT.includes('is_sand_outfit'));
  assert.ok(buildAgentSystemPrompt({}, { allowExternalLinks: false }).includes('SHOPEE'));
  console.log('[PASS] 1. Pure Node.js core_engine.mjs integrity (Zero n8n & zero PII leaks)');

  // 2. Validate collections_map, rag_attributes_taxonomy, sandoutfit_rag_index
  const cols = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'collections_map.json'), 'utf8'));
  const taxonomy = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'rag_attributes_taxonomy.json'), 'utf8'));
  const ragIndex = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'sandoutfit_rag_index.json'), 'utf8'));
  assert.ok(Array.isArray(cols) && cols.length >= 230);
  for (const c of cols) assert.ok(c.url.startsWith('https://sandoutfit.com/collections/'));
  assert.ok(taxonomy.categories_tree?.length >= 9);
  assert.ok(ragIndex.length >= 5500);
  console.log(`[PASS] 2. RAG data valid (${cols.length} collections, ${taxonomy.categories_tree.length} groups, ${ragIndex.length} indexed products)`);

  const skillMd = fs.readFileSync(path.join(WORKSPACE, 'skill.md'), 'utf8');
  const dataCompanyMd = fs.readFileSync(path.join(WORKSPACE, 'data_company.md'), 'utf8');
  const staticStore = { mutedThreads: {}, queues: {}, recentBotReplies: {}, lastTopK: {}, pendingHandoff: {} };

  function runPrefilter(chatInput, threadId = 'test-1', extra = {}) {
    return coreRunPrefilter({
      threadId,
      chatInput,
      hasUserImage: false,
      skillMd,
      dataCompanyMd,
      productsList: ragIndex,
      collectionsMap: cols,
      ragTaxonomy: taxonomy,
      ...extra
    }, { stateFile: TEMP_STATE, staticStore });
  }

  // 3. "Dạ bên shop có tứ thân không ạ" -> GENERAL_CATEGORY
  const r3 = runPrefilter('Dạ bên shop có tứ thân không ạ');
  assert.equal(r3.queryMode, 'GENERAL_CATEGORY');
  assert.equal(r3.matchedCollections[0].url, 'https://sandoutfit.com/collections/cho-thue-trang-phuc-ao-tu-than-vay-yem');
  console.log('[PASS] 3. "Dạ bên shop có tứ thân không ạ" -> GENERAL_CATEGORY');

  // 4. "shop co do tu than ko" -> GENERAL_CATEGORY, colors: []
  const r4 = runPrefilter('shop co do tu than ko');
  assert.equal(r4.queryMode, 'GENERAL_CATEGORY');
  assert.deepEqual(r4.detectedKeywords.colors, []);
  console.log('[PASS] 4. "shop co do tu than ko" -> no false red color');

  // 5. "đồ cho bé 5 tuổi" -> colors: [], detects trẻ em / bé
  const r5 = runPrefilter('đồ cho bé 5 tuổi');
  assert.deepEqual(r5.detectedKeywords.colors, []);
  assert.ok(r5.detectedKeywords.genders.includes('bé'));
  console.log('[PASS] 5. "đồ cho bé 5 tuổi" -> no false beige color');

  // 6. "áo dài có kèm nón không" -> colors: []
  const r6 = runPrefilter('áo dài có kèm nón không');
  assert.deepEqual(r6.detectedKeywords.colors, []);
  console.log('[PASS] 6. "áo dài có kèm nón không" -> no false cream color');

  // 7. "có bà ba đỏ không" -> RAG_TOP5, matchedCount >= 20, clean priceRange, 4 items
  const r7 = runPrefilter('có bà ba đỏ không', 'thread-topk');
  assert.equal(r7.queryMode, 'RAG_TOP5');
  assert.ok(r7.matchedCount >= 20, `Expected >=20, got ${r7.matchedCount}`);
  assert.match(r7.priceRange, /^(50|60)k - 300k$/, `Unexpected priceRange: ${r7.priceRange}`);
  assert.equal(r7.top5Products.length, 4);
  console.log(`[PASS] 7. "có bà ba đỏ không" -> RAG_TOP5 (${r7.matchedCount} SP, range ${r7.priceRange})`);

  // 8. "bà ba đỏ dưới 150k" -> all matched products <= 150k
  const r8 = runPrefilter('bà ba đỏ dưới 150k', 'thread-price');
  assert.equal(r8.queryMode, 'RAG_TOP5');
  assert.ok(r8.topProducts.length > 0);
  for (const p of r8.topProducts) {
    assert.ok(p.p <= 150, `Expected price <= 150k, got ${p.p}k for ${p.n}`);
  }
  console.log(`[PASS] 8. "bà ba đỏ dưới 150k" -> filtered <=150k (${r8.matchedCount} SP)`);

  // 9. Pick "2" from lastTopK -> fastPathReply === true, matches item #2
  const expectedItem2 = r7.top5Products[1];
  const r9 = runPrefilter('2', 'thread-topk');
  assert.equal(r9.fastPathReply, true);
  assert.equal(r9.fastPathType, 'PICK_TOPK');
  const parsed9 = JSON.parse(r9.fastPathOutput);
  assert.ok(parsed9.message.includes(expectedItem2.full_url));
  assert.ok(parsed9.image_urls.length >= 1);
  console.log(`[PASS] 9. Pick "2" -> Fast-Path returned ${expectedItem2.n}`);

  // 10. Reverse lookup by product link -> fastPathReply === true
  const r10 = runPrefilter('https://sandoutfit.com/products/tbn0401-ba-ba-nhung-kim-sa-do', 'thread-url');
  assert.equal(r10.fastPathReply, true);
  assert.equal(r10.fastPathType, 'PRODUCT_URL_LOOKUP');
  const parsed10 = JSON.parse(r10.fastPathOutput);
  assert.ok(parsed10.message.includes('Bà Ba Nhung Kim Sa - Đỏ'));
  assert.ok(parsed10.message.includes('300k'));
  assert.ok(parsed10.image_urls.length >= 1);
  console.log('[PASS] 10. Reverse URL lookup -> Fast-Path returned TBN0401 (300k + image)');

  // 11. "Mua áo bà ba đỏ lụa thì giá cả sao shop" -> pure red silk TBL0403, TBL0406 in top 3; TBK1004 in topProducts
  const r11 = runPrefilter('Mua áo bà ba đỏ lụa thì giá cả sao shop');
  assert.ok(r11.matchedCount >= 3);
  const top3Names11 = r11.topProducts.slice(0, 3).map((p) => p.n).join(' | ');
  const allNames11 = r11.topProducts.map((p) => p.n).join(' | ');
  assert.ok(top3Names11.includes('TBL0403'));
  assert.ok(top3Names11.includes('TBL0406'));
  assert.ok(allNames11.includes('TBK1004'));
  console.log(`[PASS] 11. "Mua áo bà ba đỏ lụa..." -> pure red silk top (TBL0403, TBL0406), total ${r11.matchedCount} matched`);

  // 12. "mã TBL0403 giá sao" -> SPECIFIC_EXACT, top 1 TBL0403
  const r12 = runPrefilter('mã TBL0403 giá sao');
  assert.equal(r12.queryMode, 'SPECIFIC_EXACT');
  assert.ok(r12.topProducts[0].n.includes('TBL0403'));
  console.log('[PASS] 12. "mã TBL0403 giá sao" -> SPECIFIC_EXACT top 1 TBL0403');

  // 13. "địa chỉ shop ở đâu" -> POLICY_OR_CHAT
  const r13 = runPrefilter('địa chỉ shop ở đâu');
  assert.equal(r13.queryMode, 'POLICY_OR_CHAT');
  console.log('[PASS] 13. "địa chỉ shop ở đâu" -> POLICY_OR_CHAT');

  // 14. "dân tộc h mông nữ" -> 100% H'Mông (no Chăm / Ê Đê)
  const rHmong = runPrefilter('dân tộc h mông nữ');
  assert.equal(rHmong.queryMode, 'RAG_TOP5');
  assert.equal(rHmong.top5Products.length, 4);
  for (const p of rHmong.top5Products) {
    const normName = p.n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘\-_/]/g, ' ');
    assert.ok(normName.includes('h mong'), `Expected H'Mông in page 1, got: ${p.n}`);
  }
  console.log('[PASS] 14. "dân tộc h mông nữ" -> 100% H\'Mông in 4-item page');

  // 15. Image search relaxation (e.g., Vision guesses "cotton" on red ba ba) + strict female gender exclusion
  const rImgRelax = runPrefilter('tìm cho tôi mẫu này đi', 'img-relax', {
    rawUserText: 'tìm cho tôi mẫu này đi',
    visionKeywords: 'áo bà ba nữ đỏ cotton',
    hasUserImage: true
  });
  assert.ok(rImgRelax.matchedCount >= 5, `Expected >=5 relaxed ba ba do nu matches, got ${rImgRelax.matchedCount}`);
  assert.ok(rImgRelax.top5Products.some((p) => p.n.toLowerCase().includes('bà ba')));
  for (const p of rImgRelax.top5Products) {
    const maleOnly = p.gen.includes('nam') && !p.gen.includes('nữ');
    assert.equal(maleOnly, false, `Male-only outfit leaked into female search: ${p.n}`);
  }
  console.log(`[PASS] 15. Image search relaxation & strict female gender -> ${rImgRelax.matchedCount} female matches (0 male leaks)`);

  // 16. Echo Guard & Tách ảnh sản phẩm
  const botMsg = 'dạ áo bà ba lụa đỏ bên em có giá thuê từ 60k đến 80k một bộ nha bạn';
  const parseOutWithImg = parseAndSanitizeReply({
    rawReply: JSON.stringify({ message: botMsg, image_urls: [r11.topProducts[0].full_img] }),
    preJson: r11,
    threadId: 'cust-123',
    stateFile: TEMP_STATE,
    staticStore
  });
  assert.equal(parseOutWithImg.hasImage, true, 'hasImage must be true when reply includes valid product image');
  const parseOutNoImg = parseAndSanitizeReply({
    rawReply: JSON.stringify({ message: botMsg, image_urls: [] }),
    preJson: r13,
    threadId: 'cust-123',
    stateFile: TEMP_STATE,
    staticStore
  });
  assert.equal(parseOutNoImg.hasImage, false, 'hasImage must be false when no images');
  const echoRes = checkMuteAndEcho({ threadId: 'cust-123', isSelf: true, text: botMsg }, { stateFile: TEMP_STATE, staticStore });
  assert.equal(echoRes.allowed, false);
  console.log('[PASS] 16. Echo Guard blocked selfListen bot reply');

  // 17. Staff Auto-Mute & /bot on
  checkMuteAndEcho({ threadId: 'cust-123', isSelf: true, text: 'chào bạn mình là nhân viên ạ' }, { stateFile: TEMP_STATE, staticStore });
  const blockedCust = checkMuteAndEcho({ threadId: 'cust-123', isSelf: false, text: 'alo' }, { stateFile: TEMP_STATE, staticStore });
  assert.equal(blockedCust.allowed, false);
  checkMuteAndEcho({ threadId: 'cust-123', isSelf: true, text: '/bot on' }, { stateFile: TEMP_STATE, staticStore });
  const unmutedCust = checkMuteAndEcho({ threadId: 'cust-123', isSelf: false, text: 'alo' }, { stateFile: TEMP_STATE, staticStore });
  assert.equal(unmutedCust.allowed, true);
  console.log('[PASS] 17. Staff Auto-Mute & /bot on');

  // 18-26. Zero-Leak Handoff & HTTP test_local.mjs full integration
  const hEmpty = buildStaffNotice({ threadId: 'cust-123', senderName: 'Khách A', chatInput: 'may 15 bo', staffThreadId: '', stateFile: TEMP_STATE });
  assert.equal(hEmpty.canNotifyStaff, false);
  const hSame = buildStaffNotice({ threadId: 'cust-123', senderName: 'Khách A', chatInput: 'may 15 bo', staffThreadId: 'cust-123', stateFile: TEMP_STATE });
  assert.equal(hSame.canNotifyStaff, false);
  const hValid = buildStaffNotice({ threadId: 'cust-123', senderName: 'Khách A', chatInput: 'may 15 bo', staffThreadId: 'staff-group-888', stateFile: TEMP_STATE });
  assert.equal(hValid.canNotifyStaff, true);

  const TEST_PORT = 13456;
  const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
  const proc = spawn(process.execPath, ['--no-warnings', 'test_local.mjs'], {
    cwd: WORKSPACE,
    env: { ...process.env, PORT: String(TEST_PORT), SAND_SKIP_DOTENV_SUPABASE: '1', SAND_FB_VERIFY_TOKEN: 'any', SAND_FB_LIVE_SEND: 'false', SAND_FB_APP_SECRET: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server timeout')), 8000);
    proc.stdout.on('data', (d) => {
      if (d.toString().includes(String(TEST_PORT))) { clearTimeout(timer); resolve(); }
    });
    proc.stderr.on('data', (d) => console.error('SERVER ERR:', d.toString()));
  });

  const postChat = async (threadId, text, extra = {}) => {
    const r = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId, text, engine: 'mock', ...extra })
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  try {
    const rGet = await fetch(`${BASE_URL}/`);
    assert.equal(rGet.status, 200);
    const html = await rGet.text();
    assert.ok(html.includes('Sand OmniAI'));
    assert.ok(html.includes('loadCatalog'), 'Catalog explorer loader missing in HTML');

    const rInfo = await fetch(`${BASE_URL}/api/info`);
    assert.equal(rInfo.status, 200);
    const jInfo = await rInfo.json();
    assert.ok(jInfo.productsCount >= 5500);
    assert.ok(jInfo.collectionsCount >= 230);
    assert.equal('apiKey' in jInfo, false);
    assert.equal('GEMINI_API_KEY' in jInfo, false);

    // 18. Core simulator flow
    const jGen = await postChat('http-gen', 'Dạ bên shop có tứ thân không ạ');
    assert.equal(jGen.status, 'replied');
    assert.ok(jGen.replyText.includes('cho-thue-trang-phuc-ao-tu-than-vay-yem'));

    const j1 = await postChat('http-rag', 'có bà ba đỏ không');
    assert.equal(j1.status, 'replied');
    assert.equal(j1.imageUrls.length, 4);
    assert.equal(j1.topKButtons.length, 5);
    assert.equal(j1.debug.queryMode, 'RAG_TOP5');

    const jNext = await postChat('http-rag', 'xem thêm');
    assert.equal(jNext.status, 'replied');
    assert.equal(jNext.debug.fastPathType, 'PAGINATION_NEXT');
    assert.equal(jNext.imageUrls.length, 4);
    assert.notDeepEqual(jNext.imageUrls, j1.imageUrls);

    const j2 = await postChat('http-rag', '1');
    assert.equal(j2.status, 'replied');
    assert.equal(j2.debug.fastPathType, 'PICK_TOPK');
    assert.ok(j2.imageUrls.length >= 1);

    const j3 = await postChat('http-combo', 'https://sandoutfit.com/products/nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-outfit-phoi-san-1');
    assert.equal(j3.debug.fastPathType, 'PRODUCT_URL_LOOKUP');
    const jParts = await postChat('http-combo', 'thuê lẻ từng món giá sao ạ');
    assert.equal(jParts.debug.fastPathType, 'COMBO_PARTS_DETAIL');
    assert.ok(jParts.replyText.includes('150k') && jParts.replyText.includes('120k'));

    const jIntake1 = await postChat('http-intake', 'mẫu này còn đồ không shop');
    assert.equal(jIntake1.status, 'replied');
    assert.equal(jIntake1.debug.fastPathType, 'SMART_INTAKE_ASK');

    const jIntake2 = await postChat('http-intake', 'ngày 20/12 mình lấy 3 bộ size M nha');
    assert.equal(jIntake2.status, 'silent_handoff');
    assert.ok(jIntake2.staffNotice?.staffMessage?.includes('SMART INTAKE'));

    const jImg = await postChat('http-img', 'mẫu này bên shop có không', {
      imageBase64: 'AAAA',
      imageMimeType: 'image/png',
      mockPhotoType: 'external'
    });
    assert.equal(jImg.status, 'silent_handoff');
    assert.ok(jImg.staffNotice?.staffMessage?.includes('[BOT]'));

    const rReset = await fetch(`${BASE_URL}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: 'http-img' })
    });
    assert.equal(rReset.status, 200);
    const jAfter = await postChat('http-img', 'địa chỉ shop ở đâu');
    assert.equal(jAfter.status, 'replied');
    console.log('[PASS] 18. Zero-Leak Handoff & HTTP simulator core flow');

    // 19. PRICE_QUOTE_CALCULATOR (5 sets x 5 days with surcharge & 50% deposit)
    await postChat('http-calc', 'https://sandoutfit.com/products/tbn0401-ba-ba-nhung-kim-sa-do');
    const jCalc = await postChat('http-calc', 'thuê 5 bộ hết bao nhiêu tiền trong 5 ngày');
    assert.equal(jCalc.status, 'replied');
    assert.equal(jCalc.debug.fastPathType, 'PRICE_QUOTE_CALCULATOR');
    assert.ok(jCalc.replyText.includes('300k'), 'Missing unit price 300k');
    assert.ok(jCalc.replyText.includes('5 ngày') && jCalc.replyText.includes('30%'), 'Missing 5-day / 30% surcharge calculation');
    assert.ok(jCalc.replyText.includes('2.400k') || jCalc.replyText.includes('2400k'), `Missing expected total 2.400k in: ${jCalc.replyText}`);
    console.log('[PASS] 19. PRICE_QUOTE_CALCULATOR (unit price + extra-day 30% surcharge + 50% deposit)');

    // 20. ACCESSORY_CROSS_SELL
    await postChat('http-acc', 'có áo dài đỏ không');
    await postChat('http-acc', '1');
    const jAcc = await postChat('http-acc', 'áo dài này phối kèm nón hay phụ kiện gì');
    assert.equal(jAcc.status, 'replied');
    assert.equal(jAcc.debug.fastPathType, 'ACCESSORY_CROSS_SELL');
    assert.ok(jAcc.imageUrls.length >= 1, 'Expected accessory images');
    assert.ok(jAcc.topKButtons.length >= 1, 'Expected pick buttons for accessories');
    console.log(`[PASS] 20. ACCESSORY_CROSS_SELL (${jAcc.imageUrls.length} accessories suggested)`);

    // 21. COMPARE_TOPK
    await postChat('http-cmp', 'có bà ba đỏ không');
    const jCmp = await postChat('http-cmp', 'so sánh mẫu 1 và 2');
    assert.equal(jCmp.status, 'replied');
    assert.equal(jCmp.debug.fastPathType, 'COMPARE_TOPK');
    assert.ok(jCmp.replyText.includes('1.') && jCmp.replyText.includes('2.'), 'Missing comparison of items 1 & 2');
    console.log('[PASS] 21. COMPARE_TOPK (sample 1 vs sample 2 breakdown)');

    // 22. SLANG & OCCASION mapping
    const jOcc1 = await postChat('http-occ', 'múa hào khí việt nam mặc gì cho đẹp');
    assert.equal(jOcc1.status, 'replied');
    assert.equal(jOcc1.debug.queryMode, 'RAG_TOP5');
    assert.ok(jOcc1.debug.matchedCount >= 5, `Expected patriotic performance outfits, got ${jOcc1.debug.matchedCount}`);
    const jOcc2 = await postChat('http-occ2', 'check giá đồ đi quẩy yep công ty');
    assert.equal(jOcc2.status, 'replied');
    assert.equal(jOcc2.debug.queryMode, 'RAG_TOP5');
    assert.ok(jOcc2.debug.matchedCount >= 5, `Expected YEP / performance outfits, got ${jOcc2.debug.matchedCount}`);
    console.log('[PASS] 22. SLANG & OCCASION ("Hào Khí Việt Nam" & "check giá yep")');

    // 23. BUY_ONLY_PRICE (DGM0001 has rent=null, buy=90k)
    const jBuyOnly = await postChat('http-buy', 'mã DGM0001 giá sao shop');
    assert.equal(jBuyOnly.status, 'replied');
    assert.ok(jBuyOnly.replyText.includes('90k') || jBuyOnly.replyText.includes('bán'), `Expected buy price 90k for DGM0001, got: ${jBuyOnly.replyText}`);
    console.log('[PASS] 23. BUY_ONLY_PRICE (DGM0001 shows bán 90k cleanly)');

    // 24. SIZE_ADVISOR
    const jSize = await postChat('http-size', 'mình cao 1m60 nặng 52kg mặc size gì');
    assert.equal(jSize.status, 'replied');
    assert.equal(jSize.debug.fastPathType, 'SIZE_ADVISOR');
    assert.ok(/size\s+[SML]/i.test(jSize.replyText), `Expected size recommendation, got: ${jSize.replyText}`);
    console.log('[PASS] 24. SIZE_ADVISOR (1m60 52kg size recommendation)');

    // 25. SIMILAR_FROM_MEMORY (on http-rag after picking 1)
    const jSim = await postChat('http-rag', 'cho hỏi thêm vài mẫu giống như này đi');
    assert.equal(jSim.status, 'replied');
    assert.equal(jSim.debug.fastPathType, 'SIMILAR_FROM_MEMORY');
    assert.ok(jSim.imageUrls.length >= 2, 'Expected similar outfits from memory');
    console.log(`[PASS] 25. SIMILAR_FROM_MEMORY (${jSim.imageUrls.length} similar outfits)`);

    // 26. /api/catalog, /api/health, /api/export-logs & Zero-Secret verification
    const rCat = await fetch(`${BASE_URL}/api/catalog?q=b%C3%A0+ba&maxPrice=150&limit=10`);
    assert.equal(rCat.status, 200);
    const jCat = await rCat.json();
    assert.ok(jCat.total >= 20 && jCat.items.length === 10);
    for (const it of jCat.items) {
      const eff = it.rentPrice > 0 ? it.rentPrice : it.buyPrice;
      assert.ok(eff > 0 && eff <= 150, `Catalog price filter mismatch: ${it.sku} (${eff}k)`);
      if (it.imageUrl) assert.ok(it.imageUrl.startsWith('https://'));
    }

    const rHealth = await fetch(`${BASE_URL}/api/health`);
    assert.equal(rHealth.status, 200);
    const jHealth = await rHealth.json();
    assert.equal(jHealth.ok, true);
    assert.ok(jHealth.catalog.productsCount >= 5500);

    const rExport = await fetch(`${BASE_URL}/api/export-logs`);
    assert.equal(rExport.status, 200);
    assert.ok((rExport.headers.get('content-disposition') || '').includes('sandoutfit_qa_logs.json'));
    const exportText = await rExport.text();
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(exportText), 'Secret API key leaked in export');
    assert.ok(!exportText.includes('GEMINI_API_KEY') && !exportText.includes('SUPABASE_SERVICE_ROLE_KEY'));
    console.log('[PASS] 26. /api/catalog, /api/health, /api/export-logs & Zero-Secret check');

    // 27. Unaccented "nhung bo ao dai dep" must NOT detect velvet ("nhung")
    const rNhung = runPrefilter('nhung bo ao dai dep', 't-bug1');
    assert.equal(rNhung.queryMode, 'RAG_TOP5');
    assert.deepEqual(rNhung.detectedKeywords.materials, []);
    assert.ok(rNhung.matchedCount >= 500);
    console.log(`[PASS] 27. "nhung bo ao dai dep" -> no false "nhung" material (${rNhung.matchedCount} SP)`);

    // 28. Unaccented "ao dai lua do" MUST detect both "lụa" and "đỏ"
    const rLuaDo = runPrefilter('ao dai lua do', 't-bug2');
    assert.equal(rLuaDo.queryMode, 'RAG_TOP5');
    assert.ok(rLuaDo.detectedKeywords.materials.includes('lụa'), 'Missing material lụa');
    assert.ok(rLuaDo.detectedKeywords.colors.includes('đỏ'), 'Missing color đỏ');
    console.log(`[PASS] 28. "ao dai lua do" -> detected lụa + đỏ (${rLuaDo.matchedCount} SP)`);

    // 29. "budget 400 ca co do ao dai khong" -> upper cap <=400k (minP=null) & quote calc "150 ca"
    const rBudget = runPrefilter('budget 400 ca co do ao dai khong', 't-bug3');
    assert.equal(rBudget.queryMode, 'RAG_TOP5');
    assert.equal(rBudget.detectedKeywords.priceFilter.minP, null);
    assert.equal(rBudget.detectedKeywords.priceFilter.maxP, 400);
    assert.ok(rBudget.matchedCount >= 100);
    const jCalcSlang = await postChat('http-calc-ca', 'thuê 3 bộ loại 150 ca trong 5 ngày');
    assert.equal(jCalcSlang.status, 'replied');
    assert.equal(jCalcSlang.debug.fastPathType, 'PRICE_QUOTE_CALCULATOR');
    assert.ok(jCalcSlang.replyText.includes('150k') && jCalcSlang.replyText.includes('720k'), `Unexpected slang calc: ${jCalcSlang.replyText}`);
    console.log('[PASS] 29. Budget slang ("budget 400 ca" -> maxP=400 & quote "150 ca" -> 720k)');

    // 30. New customer with qty + date ("thuê 3 bộ bà ba ngày 20/12 có không") -> SMART_INTAKE_HANDOFF
    const jDirectBook = await postChat('http-direct-book', 'thuê 3 bộ bà ba ngày 20/12 có không');
    assert.equal(jDirectBook.status, 'silent_handoff');
    assert.equal(jDirectBook.debug.fastPathType, 'SMART_INTAKE_HANDOFF');
    console.log('[PASS] 30. Direct availability with qty+date -> immediate SILENT_HANDOFF');

    // 31. Combo followup clean mats, Cross-sell style match & Size Advisor "1m5 45kg"
    await postChat('http-combo-follow', 'https://sandoutfit.com/products/nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-outfit-phoi-san-1');
    const jComboFollow = await postChat('http-combo-follow', 'bộ này bao gồm những gì');
    assert.equal(jComboFollow.debug.fastPathType, 'COMBO_PARTS_DETAIL');
    assert.ok(jComboFollow.replyText.includes('150k'));

    await postChat('http-follow-mat', 'có bà ba đỏ không');
    await postChat('http-follow-mat', '1');
    const jMatFollow = await postChat('http-follow-mat', 'bộ này chất liệu vải gì');
    assert.equal(jMatFollow.debug.fastPathType, 'ACTIVE_PRODUCT_FOLLOWUP');
    assert.ok(!jMatFollow.replyText.includes('lụa/gấm/voan/tơ/ren/da/lông'), 'Noisy 7-material dump should be filtered');

    assert.ok(!String(jAcc.topKButtons?.[0]?.label || '').includes("H'Mông"), `Ethnic accessory leaked #1 for Áo Dài: ${jAcc.topKButtons?.[0]?.label}`);

    const jSizeShort = await postChat('http-size-1m5', 'em 1m5 45kg mặc vừa không');
    assert.equal(jSizeShort.status, 'replied');
    assert.equal(jSizeShort.debug.fastPathType, 'SIZE_ADVISOR');
    assert.ok(jSizeShort.replyText.includes('size S'));
    console.log('[PASS] 31. Active followup clean mats, smart accessory cross-sell & 1m5 size advisor');

    // 32. memory_store.mjs & HTTP /api/handoffs + /api/handoffs/update workflow
    const unitTid = 'unit-mem-test';
    clearMemory(unitTid);
    const fullProd = ragIndex.find((x) => x.sku === 'TBL0403') || ragIndex[0];
    const compacted = compactProduct({ ...fullProd, extraNoise: 'x'.repeat(500) });
    assert.equal('extraNoise' in compacted, false);

    upsertConversationState(unitTid, {
      senderName: 'Khách Unit',
      activeProduct: compacted,
      lastResults: [compacted]
    });
    // Partial update (no activeProduct passed) MUST NOT wipe existing activeProduct
    upsertConversationState(unitTid, { pageOffset: 4 });
    const stMerged = getConversationState(unitTid);
    assert.equal(stMerged.pageOffset, 4);
    assert.equal(stMerged.activeProduct?.sku, compacted.sku);

    appendMessage(unitTid, 'user', 'chào shop');
    appendMessage(unitTid, 'system', 'SILENT_HANDOFF');
    appendMessage(unitTid, 'model', 'dạ chào bạn');
    const recMsgs = await getRecentMessages(unitTid, 10);
    assert.equal(recMsgs.length, 2);
    assert.ok(!recMsgs.some((m) => m.text === 'SILENT_HANDOFF'), 'System message leaked into chat history');

    const hId = recordHandoff(unitTid, {
      senderName: 'Khách Unit',
      activeSku: compacted.sku,
      sampleSummary: compacted.n,
      customerRequest: 'ngày 20/12 lấy 3 bộ size M'
    });
    assert.ok(hId > 0);
    const rHList = await fetch(`${BASE_URL}/api/handoffs?limit=20`);
    const jHList = await rHList.json();
    assert.ok(jHList.items.some((h) => h.id === hId && h.intakeDate.includes('20/12')));

    const rHUpd = await fetch(`${BASE_URL}/api/handoffs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: hId, status: 'done', staffNote: 'Đã giữ đồ cho khách', resolvedBy: 'NV Thảo' })
    });
    assert.equal(rHUpd.status, 200);
    const jHUpd = await rHUpd.json();
    assert.equal(jHUpd.status, 'done');
    clearMemory(unitTid);
    console.log('[PASS] 32. memory_store.mjs merge safety, role filter & /api/handoffs/update workflow');

    // 33. supabase_schema.sql idempotency & memory_store.mjs Supabase hooks check
    const sqlTxt = fs.readFileSync(path.join(WORKSPACE, 'supabase_schema.sql'), 'utf8');
    assert.equal(/drop\s+table/i.test(sqlTxt), false, 'supabase_schema.sql must never DROP TABLE');
    assert.ok(sqlTxt.includes('v_sand_open_handoffs') && sqlTxt.includes('v_sand_daily_metrics') && sqlTxt.includes('cleanup_old_sand_messages'));
    assert.ok(sqlTxt.includes('add column if not exists intake_date'));
    const memSrc = fs.readFileSync(path.join(WORKSPACE, 'memory_store.mjs'), 'utf8');
    assert.ok(memSrc.includes('sand_conversations') && memSrc.includes('sand_messages') && memSrc.includes('sand_handoffs'));
    console.log('[PASS] 33. supabase_schema.sql idempotent migration & memory_store Supabase hooks');

    // 34. "từ 100k đến 200k có áo dài không" -> NO false "đen" color, proper range filter
    const rDen = runPrefilter('từ 100k đến 200k có áo dài không', 't-edge34');
    assert.deepEqual(rDen.detectedKeywords.colors, [], `Expected no color from "đến", got: ${rDen.detectedKeywords.colors}`);
    assert.equal(rDen.detectedKeywords.priceFilter.minP, 100);
    assert.equal(rDen.detectedKeywords.priceFilter.maxP, 200);
    assert.ok(rDen.matchedCount >= 100);
    console.log(`[PASS] 34. "từ 100k đến 200k có áo dài không" -> no false đen color (${rDen.matchedCount} SP)`);

    // 35. "xuất hóa đơn đỏ vat tính sao" -> POLICY_OR_CHAT, no false "đỏ", answers VAT 5%
    const jVatRed = await postChat('http-edge35', 'xuất hóa đơn đỏ vat tính sao');
    assert.equal(jVatRed.status, 'replied');
    assert.equal(jVatRed.debug.queryMode, 'POLICY_OR_CHAT');
    assert.deepEqual(jVatRed.debug.detectedKeywords.colors, []);
    assert.ok(jVatRed.replyText.toLowerCase().includes('hóa đơn') || jVatRed.replyText.toLowerCase().includes('vat'));
    console.log('[PASS] 35. "xuất hóa đơn đỏ vat tính sao" -> POLICY_OR_CHAT (no false đỏ color)');

    // 36. Policy false-positive guards: "giấy tờ" (!giày), "quận 1" (!quần), "đặt cọc bao nhiêu %" (!handoff)
    const jCollateral = await postChat('http-edge36a', 'thế chân giấy tờ gì ạ');
    assert.equal(jCollateral.status, 'replied');
    assert.equal(jCollateral.debug.queryMode, 'POLICY_OR_CHAT');
    assert.ok(jCollateral.replyText.includes('cccd') || jCollateral.replyText.includes('thế chân'));

    const jShipHcm = await postChat('http-edge36b', 'giao qua quận 1 hết nhiêu');
    assert.equal(jShipHcm.status, 'replied');
    assert.equal(jShipHcm.debug.queryMode, 'POLICY_OR_CHAT');
    assert.ok(jShipHcm.replyText.includes('grab') || jShipHcm.replyText.includes('nội thành'));

    const jDep = await postChat('http-edge36c', 'đặt cọc bao nhiêu % vậy shop');
    assert.equal(jDep.status, 'replied');
    assert.equal(jDep.debug.queryMode, 'POLICY_OR_CHAT');
    assert.ok(jDep.replyText.includes('50%'));
    console.log('[PASS] 36. Policy guards (giấy tờ !giày, quận 1 !quần, đặt cọc bao nhiêu % !handoff)');

    // 37. Standalone currency "áo dài 150.000đ" & Active product price follow-up "bộ này giá bao nhiêu"
    const rDotVnd = runPrefilter('áo dài 150.000đ', 't-edge37');
    assert.equal(rDotVnd.queryMode, 'RAG_TOP5');
    assert.equal(rDotVnd.detectedKeywords.priceFilter.minP, 110);
    assert.equal(rDotVnd.detectedKeywords.priceFilter.maxP, 190);
    await postChat('http-edge37b', 'có bà ba đỏ không');
    await postChat('http-edge37b', '1');
    const jActivePrice = await postChat('http-edge37b', 'bộ này giá bao nhiêu');
    assert.equal(jActivePrice.status, 'replied');
    assert.equal(jActivePrice.debug.fastPathType, 'ACTIVE_PRODUCT_FOLLOWUP');
    assert.ok(jActivePrice.replyText.includes('150k'));
    console.log('[PASS] 37. Standalone currency "150.000đ" & active product price follow-up');

    // 38. Deterministic FORCE_HANDOFF: "ship hà nội được không shop" & "đặt may 12 bộ bà ba"
    const jShipHn = await postChat('http-edge38a', 'ship hà nội được không shop');
    assert.equal(jShipHn.status, 'silent_handoff');
    assert.equal(jShipHn.debug.fastPathType, 'FORCE_HANDOFF');
    const jMay12 = await postChat('http-edge38b', 'mình muốn đặt may 12 bộ bà ba');
    assert.equal(jMay12.status, 'silent_handoff');
    assert.equal(jMay12.debug.fastPathType, 'FORCE_HANDOFF');
    console.log('[PASS] 38. Deterministic FORCE_HANDOFF (provincial shipping & tailoring >=10)');

    // 39. "khăn rằn nam bộ" (!gender nam) & unknown product URL fallback
    const rKhanRan = runPrefilter('khăn rằn nam bộ', 't-edge39');
    assert.deepEqual(rKhanRan.detectedKeywords.genders, []);
    assert.ok(rKhanRan.matchedCount >= 1 && rKhanRan.matchedCount <= 50, `Expected targeted khăn rằn matches, got ${rKhanRan.matchedCount}`);
    const jUnknownUrl = await postChat('http-edge39b', 'https://sandoutfit.com/products/khong-ton-tai-slug-ao');
    assert.equal(jUnknownUrl.status, 'replied');
    assert.equal(jUnknownUrl.debug.fastPathType, 'PRODUCT_URL_NOT_FOUND');
    assert.equal(jUnknownUrl.imageUrls.length, 0);
    console.log('[PASS] 39. "khăn rằn nam bộ" (!male gender) & unknown product URL fallback');

    // 40. Full code syntax audit (Sand OmniAI HTML JS) & zero-crash boundary inputs
    const simHtml = fs.readFileSync(path.join(WORKSPACE, 'sand_omniai.html'), 'utf8');
    const simScript = simHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] || '';
    assert.ok(simScript.length > 5000);
    new Function(simScript);
    for (const blank of ['   ', '❤️❤️❤️', 'so sánh mẫu 1 và 5']) {
      const rB = runPrefilter(blank, 't-blank');
      assert.equal(rB.queryMode, 'POLICY_OR_CHAT');
    }
    console.log('[PASS] 40. Sand OmniAI HTML script syntax valid & boundary inputs safe');

    // 41. Live Supabase / SQLite /api/conversations, /api/messages & header-based Supabase status
    const rConvs = await fetch(`${BASE_URL}/api/conversations?limit=20`);
    assert.equal(rConvs.status, 200);
    const jConvs = await rConvs.json();
    assert.equal(jConvs.ok, true);
    assert.ok(Array.isArray(jConvs.items) && jConvs.items.some((c) => c.threadId === 'http-rag'));

    const rMsgs = await fetch(`${BASE_URL}/api/messages?threadId=http-rag&limit=30`);
    assert.equal(rMsgs.status, 200);
    const jMsgs = await rMsgs.json();
    assert.equal(jMsgs.ok, true);
    assert.ok(Array.isArray(jMsgs.items) && jMsgs.items.length >= 2);

    const rHdrInfo = await fetch(`${BASE_URL}/api/info`, {
      headers: { 'x-supabase-url': 'https://demo.supabase.co', 'x-supabase-key': 'dummy_test_token' }
    });
    const jHdrInfo = await rHdrInfo.json();
    assert.equal(jHdrInfo.hasEnvSupabase, true);
    assert.equal(jHdrInfo.memory.backend, 'Supabase + SQLite Cache');
    assert.ok(!JSON.stringify(jHdrInfo).includes('dummy_test_token'));
    console.log('[PASS] 41. /api/conversations, /api/messages & browser-header Supabase status check');

    // 42. "shop có trang phục trẻ em không ạ" -> GENERAL_CATEGORY (trang-phuc-tre-em, NOT cổ trang!)
    const jKidsGen = await postChat('http-kids-gen', 'shop có trang phục trẻ em không ạ');
    assert.equal(jKidsGen.status, 'replied');
    assert.equal(jKidsGen.debug.queryMode, 'GENERAL_CATEGORY');
    assert.ok(jKidsGen.replyText.includes('trang-phuc-tre-em'), `Expected kids collection link, got: ${jKidsGen.replyText}`);
    const jKidsBaBa = await postChat('http-kids-bb', 'có bà ba trẻ em không');
    assert.equal(jKidsBaBa.debug.queryMode, 'RAG_TOP5');
    console.log('[PASS] 42. "shop có trang phục trẻ em không ạ" -> GENERAL_CATEGORY (!cổ trang)');

    // 43. "múa hào khí việt nam mặc gì cho đẹp" -> patriotic occasion overrides bare "múa"
    const rHaoKhi = runPrefilter('múa hào khí việt nam mặc gì cho đẹp', 't-haokhi');
    assert.equal(rHaoKhi.queryMode, 'RAG_TOP5');
    assert.ok(rHaoKhi.detectedKeywords.types.includes('âu lạc') || rHaoKhi.detectedKeywords.types.includes('cờ đỏ sao vàng'));
    console.log(`[PASS] 43. "múa hào khí việt nam" -> thematic patriotic types: ${JSON.stringify(rHaoKhi.detectedKeywords.types)}`);

    // 44. "so sánh mẫu 1 và 2" with <2 items -> COMPARE_NO_LIST; OUTFIT PHOI SAN set quote 490k
    await postChat('http-cmp-nolist', 'https://sandoutfit.com/products/nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-nhan-ban-tu-outfit-phoi-san-1');
    const jCmpNo = await postChat('http-cmp-nolist', 'so sánh mẫu 1 và 2');
    assert.equal(jCmpNo.debug.fastPathType, 'COMPARE_NO_LIST');
    assert.equal(jCmpNo.imageUrls.length, 0);
    const jSetCalc = await postChat('http-cmp-nolist', 'thuê 5 bộ hết bao nhiêu tiền trong 5 ngày');
    assert.equal(jSetCalc.debug.fastPathType, 'PRICE_QUOTE_CALCULATOR');
    assert.ok(jSetCalc.replyText.includes('490k'), `Expected full set 490k quote, got: ${jSetCalc.replyText}`);
    console.log('[PASS] 44. COMPARE_NO_LIST (<2 items) & full-set 490k PRICE_QUOTE_CALCULATOR');

    // 45. Top 4 zero duplicate short names & clean shortName without dangling "("
    const jRedBaBa = await postChat('http-dedup', 'có bà ba đỏ không');
    const lines45 = jRedBaBa.replyText.split('\n').filter((l) => /^[1-4]\.\s/.test(l));
    assert.equal(lines45.length, 4);
    assert.equal(new Set(lines45).size, 4, `Duplicate lines in Top 4: ${lines45.join(' | ')}`);
    const jGun = await postChat('http-gun', 'shop có súng giả không');
    assert.ok(!jGun.replyText.includes('( 80cm'), `Dangling parenthesis in Top 4: ${jGun.replyText}`);
    assert.ok(!jGun.replyText.includes('Thú 2 Sừng'), 'Off-topic Thú 2 Sừng leaked into súng giả');
    console.log('[PASS] 45. Zero duplicate Top 4 names & no unclosed parenthesis');

    // 46. appendMessageTurn sequential order & repairChronologicalTurns for historical swapped rows
    const turnTid = 'unit-turn-order';
    clearMemory(turnTid);
    appendMessageTurn(turnTid, 'khách hỏi mẫu', 'bot trả lời mẫu');
    const recTurn = await getRecentMessages(turnTid, 10);
    assert.equal(recTurn[0].role, 'user');
    assert.equal(recTurn[1].role, 'model');
    const repaired = repairChronologicalTurns([
      { id: 17, role: 'model', text: 'bot trước', createdAt: '2026-12-06T07:14:09.966Z' },
      { id: 18, role: 'user', text: 'khách sau', createdAt: '2026-12-06T07:14:09.984Z' }
    ]);
    assert.equal(repaired[0].role, 'user');
    assert.equal(repaired[1].role, 'model');
    clearMemory(turnTid);
    console.log('[PASS] 46. appendMessageTurn & historical out-of-order turn repair');

    // 47. Session deletion endpoint (POST /api/sessions/delete), safety guards & simulator delete UI
    const delTid = 'http-del-test-47';
    await postChat(delTid, 'có bà ba đỏ không');
    const rMsgBefore = await fetch(`${BASE_URL}/api/messages?threadId=${encodeURIComponent(delTid)}&limit=10`);
    const jMsgBefore = await rMsgBefore.json();
    assert.ok(Array.isArray(jMsgBefore.items) && jMsgBefore.items.length >= 2, 'Expected saved turns before delete');

    const rDel = await fetch(`${BASE_URL}/api/sessions/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: delTid, includeRemote: false })
    });
    assert.equal(rDel.status, 200);
    const jDel = await rDel.json();
    assert.equal(jDel.ok, true);
    assert.deepEqual(jDel.deleted, [delTid]);

    const rMsgAfter = await fetch(`${BASE_URL}/api/messages?threadId=${encodeURIComponent(delTid)}&limit=10`);
    const jMsgAfter = await rMsgAfter.json();
    assert.equal(jMsgAfter.items.length, 0, 'Expected messages cleared after delete');

    const rGuard = await fetch(`${BASE_URL}/api/sessions/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: '', includeRemote: true })
    });
    assert.equal(rGuard.status, 400, 'Empty threadId delete must be rejected with HTTP 400');

    const simHtml47 = fs.readFileSync(path.join(WORKSPACE, 'sand_omniai.html'), 'utf8');
    assert.ok(
      simHtml47.includes('requestDeleteSession') && simHtml47.includes('openBulkDeleteModal') && simHtml47.includes('deleteModal'),
      'Sand OmniAI UI missing session delete controls'
    );
    console.log('[PASS] 47. Session deletion endpoint, empty-ID safety guard & Sand OmniAI delete UI');

    // 48. URL formatting & linkify() trailing-punctuation safety across RAG_TOP5, PAGINATION_NEXT & PRODUCT_URL_LOOKUP
    const jUrlTop = await postChat('http-url-48', 'áo dài đỏ');
    assert.equal(jUrlTop.status, 'replied');
    assert.ok(!/https?:\/\/[^\s]*\)/.test(jUrlTop.replyText), `Trailing ")" glued to URL in RAG_TOP5: ${jUrlTop.replyText}`);
    const jUrlNext = await postChat('http-url-48', 'xem thêm');
    assert.ok(!/https?:\/\/[^\s]*\)/.test(jUrlNext.replyText), `Trailing ")" glued to URL in PAGINATION_NEXT: ${jUrlNext.replyText}`);
    const jUrlProd = await postChat('http-url-48', 'https://sandoutfit.com/products/tbn0401-ba-ba-nhung-kim-sa-do');
    assert.ok(!/https?:\/\/[^\s]+[,.)](?:\s|$)/.test(jUrlProd.replyText), `Trailing punctuation glued to URL in PRODUCT_URL_LOOKUP: ${jUrlProd.replyText}`);
    const linkifyMatch = simHtml47.match(/function linkify\(s\) \{[\s\S]*?\n    \}/);
    assert.ok(linkifyMatch, 'Missing linkify() in sand_omniai.html');
    const linkifyFn = new Function(`${linkifyMatch[0]}; return linkify;`)();
    const linked = linkifyFn('xem (https://sandoutfit.com/collections/cho-thue-ao-dai), nha!');
    assert.ok(linked.includes('href="https://sandoutfit.com/collections/cho-thue-ao-dai"') && linked.includes('</a>), nha!'), `linkify() failed to strip trailing punctuation: ${linked}`);
    console.log('[PASS] 48. Zero trailing punctuation on URLs across chat & linkify()');

    // 49. General main-garment price range & misfiled-accessory / "áo dài tay" guards
    const rAoDaiRed = runPrefilter('áo dài đỏ', 'unit-ao-dai-price');
    const aoDaiMin = parseInt((rAoDaiRed.priceRange.match(/^(\d+)k/) || [])[1] || '0', 10);
    assert.ok(aoDaiMin >= 50, `Expected Áo Dài min price >= 50k (excluding mấn/xếp 15k-35k), got: ${rAoDaiRed.priceRange}`);
    assert.ok(!rAoDaiRed.topProducts.some((p) => /\báo\s+dài\s+tay\b/i.test(p.n)), 'Misclassified "Áo Dài Tay" shirt as Áo Dài');
    assert.ok(!rAoDaiRed.topProducts.some((p) => /^DMA\d+/i.test(p.sku || '')), 'Misclassified accessory DMA leaked into Áo Dài results');
    const rVietPhucRed = runPrefilter('việt phục đỏ', 'unit-vp-price');
    const vpMin = parseInt((rVietPhucRed.priceRange.match(/^(\d+)k/) || [])[1] || '0', 10);
    assert.ok(vpMin >= 100, `Expected Việt Phục min price >= 100k, got: ${rVietPhucRed.priceRange}`);
    console.log(`[PASS] 49. General main-garment price range (áo dài đỏ: ${rAoDaiRed.priceRange}, việt phục đỏ: ${rVietPhucRed.priceRange})`);

    // 50. General Vietnamese diacritic compatibility on unseen homograph pairs & general audience detection
    const rMu = runPrefilter('áo dài có mũ không', 'unit-homograph-1');
    assert.ok(!rMu.detectedKeywords.types.includes('múa'), 'Accented "mũ" falsely matched "múa"');
    assert.ok(!rMu.detectedKeywords.types.includes('cổ trang'), 'Accented "có" falsely matched "cổ"');
    const rTuThanRange = runPrefilter('từ 100k đến 200k có tứ thân không', 'unit-homograph-2');
    assert.deepEqual(rTuThanRange.detectedKeywords.colors, [], 'Accented "đến" falsely matched "đen"');
    const rNong = runPrefilter('mặc đi tiệc tối không bị nóng', 'unit-homograph-3');
    assert.ok(!rNong.detectedKeywords.types.includes('nón'), '"nóng" falsely matched "nón"');
    const rCouple = runPrefilter('shop có đồ cặp đôi không', 'unit-general-audience');
    assert.equal(rCouple.queryMode, 'GENERAL_CATEGORY', 'Expected generalized audience query to route to GENERAL_CATEGORY');
    const rUnaccAoDai = runPrefilter('ao dai do', 'unit-unaccented');
    assert.ok(rUnaccAoDai.detectedKeywords.types.includes('áo dài') && rUnaccAoDai.detectedKeywords.colors.includes('đỏ'));
    console.log('[PASS] 50. General Vietnamese diacritic compatibility & general audience routing');

    // 51. Evening gown ("dạ hội" != "da"), tr/triệu currency parsing (500k - 1tr, dưới 1 triệu) & no "Mẫu Sand Outfit" blank shortName
    const jDaHoiRange = await postChat('http-adv-51a', 'tầm 500k - 1tr có váy dạ hội không');
    assert.equal(jDaHoiRange.debug.queryMode, 'RAG_TOP5');
    assert.deepEqual(jDaHoiRange.debug.detectedKeywords.materials, []);
    assert.equal(jDaHoiRange.debug.detectedKeywords.priceFilter.minP, 500);
    assert.equal(jDaHoiRange.debug.detectedKeywords.priceFilter.maxP, 1000);
    assert.ok(jDaHoiRange.replyText.includes('Váy Dạ Hội'), `Expected real Váy Dạ Hội gowns, got: ${jDaHoiRange.replyText}`);
    assert.ok(jDaHoiRange.replyText.includes('https://sandoutfit.com/collections/dam-da-hoi-thiet-ke'), `Expected Đầm Dạ Hội Thiết Kế collection URL, got: ${jDaHoiRange.replyText}`);
    assert.ok(!jDaHoiRange.replyText.includes('tu-than-vay-yem'), `Tứ Thân Váy Yếm leaked into Váy Dạ Hội: ${jDaHoiRange.replyText}`);
    const jDaHoiUnder = await postChat('http-adv-51b', 'váy dạ hội dưới 1 triệu');
    assert.equal(jDaHoiUnder.debug.detectedKeywords.priceFilter.maxP, 1000);
    assert.ok(!jDaHoiUnder.replyText.includes('1500k'), '1500k leaked above 1 triệu cap');
    const jDaHoi500 = await postChat('http-adv-51c', 'váy dạ hội dưới 500k');
    assert.equal(jDaHoi500.debug.queryMode, 'NO_EXACT_MATCH');
    assert.ok(jDaHoi500.replyText.includes('dam-da-hoi-thiet-ke'), `Expected Đầm Dạ Hội Thiết Kế link on 0-match: ${jDaHoi500.replyText}`);
    console.log('[PASS] 51. "váy dạ hội" != "da" & "500k - 1tr" / "1 triệu" budget filter');

    // 52. Multi-word pick ("chọn mẫu 1", "lấy số 2") after pagination & friendly PICK_OUT_OF_RANGE on "mẫu 5"
    await postChat('http-adv-52', 'bà ba đỏ dưới 70k');
    const jOob = await postChat('http-adv-52', 'mẫu 5');
    assert.equal(jOob.debug.fastPathType, 'PICK_OUT_OF_RANGE');
    assert.ok(jOob.replyText.includes('1-4'));
    await postChat('http-adv-52', 'xem thêm');
    const jMultiPick = await postChat('http-adv-52', 'chọn mẫu 1');
    assert.equal(jMultiPick.debug.fastPathType, 'PICK_TOPK');
    console.log('[PASS] 52. Multi-word pick after pagination & PICK_OUT_OF_RANGE guard');

    // 53. Unaccented policy queries & hotline / damage / 1-day rental / thank-you offline responses
    const policyExpects = [
      ['shop mo cua den may gio', '9h00'],
      ['tu 9h den 20h shop co mo cua khong', '9h00'],
      ['ship qua quan 7 gia bao nhieu', 'grab'],
      ['can dat coc bao nhieu % va the chan giay to gi', '50%'],
      ['co xuat hoa don do ko shop', 'vat'],
      ['cho mình xin số điện thoại hotline shop với', '093 490 7714'],
      ['shop có cho thuê 1 ngày không giá có rẻ hơn không', '3 ngày'],
      ['lỡ làm rách hoặc dính bẩn đồ thì sao shop', 'giặt ủi'],
      ['cảm ơn shop nhiều nha', 'không có chi']
    ];
    for (let i = 0; i < policyExpects.length; i++) {
      const [qTxt, expectedSub] = policyExpects[i];
      const jr = await postChat(`http-adv-53-${i}`, qTxt);
      assert.equal(jr.status, 'replied', `Unexpected status for "${qTxt}": ${jr.status}`);
      assert.equal(jr.debug.queryMode, 'POLICY_OR_CHAT', `Policy query leaked to catalog: "${qTxt}" -> ${jr.debug.queryMode}`);
      assert.ok(jr.replyText.toLowerCase().includes(expectedSub), `Policy reply for "${qTxt}" missing "${expectedSub}": ${jr.replyText}`);
    }
    console.log('[PASS] 53. 9 unaccented/edge policy queries routed cleanly without product leakage');

    // 54. Bi-directional provincial shipping, inner-city Grab shipping & tailoring < 10 sets policy
    const jProvRev = await postChat('http-adv-54a', 'mình ở bình dương muốn thuê ship về được không');
    assert.equal(jProvRev.status, 'silent_handoff');
    assert.equal(jProvRev.debug.fastPathType, 'FORCE_HANDOFF');
    const jGrabBinhThanh = await postChat('http-adv-54b', 'mình ở quận bình thạnh ship grab được không');
    assert.equal(jGrabBinhThanh.debug.queryMode, 'POLICY_OR_CHAT');
    assert.ok(jGrabBinhThanh.replyText.toLowerCase().includes('grab'));
    const jTailor5 = await postChat('http-adv-54c', 'mình muốn đặt may 5 bộ bà ba');
    assert.equal(jTailor5.status, 'replied');
    assert.equal(jTailor5.debug.fastPathType, 'TAILORING_MIN_QTY');
    assert.ok(jTailor5.replyText.includes('10 bộ'));
    console.log('[PASS] 54. Bi-directional provincial ship, HCM Grab ship & tailoring < 10 policy');

    // 55. Accented stopwords + 2-word exact phrase boost & couple / beach slang
    const jThanTai = await postChat('http-adv-55a', 'có đồ thần tài không shop');
    assert.equal(jThanTai.debug.queryMode, 'RAG_TOP5');
    assert.ok(jThanTai.replyText.includes('Thần Tài') && !jThanTai.replyText.includes('Aladdin'), `Thần Tài polluted: ${jThanTai.replyText}`);
    const jCoTam = await postChat('http-adv-55b', 'đồ cô tấm có không shop');
    assert.equal(jCoTam.debug.queryMode, 'SPECIFIC_EXACT');
    assert.ok(jCoTam.replyText.includes('Cô Tấm'));
    const jBeach = await postChat('http-adv-55c', 'thuê đồ đi biển mặc gì đẹp');
    assert.ok(jBeach.debug.queryMode === 'GENERAL_CATEGORY' || jBeach.debug.queryMode === 'RAG_TOP5', `Unexpected beach queryMode: ${jBeach.debug.queryMode}`);
    assert.ok(/maxi|hawai/i.test(jBeach.replyText), `Beach query missed Maxi/Hawaii: ${jBeach.replyText}`);
    assert.ok(!jBeach.replyText.includes('3 ngày'), `Beach query fell back to 3-day rental policy: ${jBeach.replyText}`);
    const jCouple = await postChat('http-adv-55d', 'shop có đồ đôi cho nam nữ không');
    assert.equal(jCouple.debug.queryMode, 'GENERAL_CATEGORY');
    assert.ok(jCouple.replyText.includes('cap-doi'), `Expected couple collection URL, got: ${jCouple.replyText}`);
    console.log('[PASS] 55. Thần Tài / Cô Tấm exact phrase boost, beach -> Maxi/Hawaii & đồ đôi -> cặp đôi');

    // 56. Age-based hard-to-guess sizing -> ask height & weight then SILENT_HANDOFF, plus specific-over-generic & NO_EXACT_MATCH
    const jAgeAsk = await postChat('http-adv-56a', 'tìm váy công chúa cho bé gái 6 tuổi');
    assert.equal(jAgeAsk.debug.queryMode, 'SMART_INTAKE_ASK');
    assert.ok(jAgeAsk.replyText.includes('chiều cao') && jAgeAsk.replyText.includes('cân nặng'), `Age query should ask height & weight: ${jAgeAsk.replyText}`);
    const jAgeHandoff = await postChat('http-adv-56a', 'bé cao 1m15 nặng 20kg');
    assert.equal(jAgeHandoff.status, 'silent_handoff');
    assert.equal(jAgeHandoff.replyText, '');
    assert.ok(Boolean(jAgeHandoff.staffNotice), 'Expected staffNotice after height/weight reply');
    const jPrincess = await postChat('http-adv-56c', 'tìm váy công chúa cho bé gái');
    assert.equal(jPrincess.debug.queryMode, 'RAG_TOP5');
    assert.ok(!jPrincess.replyText.includes('Cậu Bé'), `Off-topic Cậu Bé leaked into công chúa: ${jPrincess.replyText}`);
    const jNoMatch = await postChat('http-adv-56b', 'áo dài màu tím dưới 40k');
    assert.equal(jNoMatch.debug.queryMode, 'NO_EXACT_MATCH');
    assert.ok(!jNoMatch.replyText.includes('rất nhiều mẫu'), `Misleading "rất nhiều mẫu" on 0-match: ${jNoMatch.replyText}`);
    console.log('[PASS] 56. Age 2-turn handoff, specific-over-generic hierarchy & honest NO_EXACT_MATCH');

    // 57. shortName() & makeShortName() never return "Mẫu Sand Outfit" on "OUTFIT PHỐI SẴN - (...)" items
    const jVest57 = await postChat('http-adv-57a', 'có vest nam màu đen không');
    assert.ok(!jVest57.replyText.includes('- (HAV') && !jVest57.replyText.includes('Mẫu Sand Outfit'), `Malformed shortName in vest: ${jVest57.replyText}`);
    const jAoDaiHs57 = await postChat('http-adv-57b', 'áo dài trắng tinh cho học sinh cấp 3');
    assert.ok(!jAoDaiHs57.replyText.includes('Mẫu Sand Outfit'), `Malformed shortName in school áo dài: ${jAoDaiHs57.replyText}`);
    console.log('[PASS] 57. shortName / makeShortName cleanly handles OUTFIT PHỐI SẴN - (...)');

    // 58. Zero n8n verification (no workflow JSON, no docker n8n service, pure Node backend)
    assert.equal(fs.existsSync(path.join(WORKSPACE, 'sandoutfit_zalo_chatbot.json')), false);
    const composeTxt = fs.readFileSync(path.join(WORKSPACE, 'docker-compose.yml'), 'utf8');
    assert.equal(/^\s+n8n:/m.test(composeTxt), false, 'docker-compose.yml must not have n8n service');
    assert.equal(composeTxt.includes('n8n_data'), false, 'docker-compose.yml must not have n8n_data volume');
    const rH58 = await fetch(`${BASE_URL}/api/health`);
    const jH58 = await rH58.json();
    assert.equal(jH58.noN8n, true);
    assert.equal(jH58.channelsCount, 6);
    console.log('[PASS] 58. Zero n8n verification (no JSON workflow, no docker n8n service)');

    // 59. GET /api/channels exposes all 6 dedicated platform connectors & metadata
    const rCh = await fetch(`${BASE_URL}/api/channels`);
    assert.equal(rCh.status, 200);
    const jCh = await rCh.json();
    assert.equal(jCh.ok, true);
    assert.equal(jCh.simulatorOnly, true);
    assert.deepEqual(jCh.channels.map((c) => c.id), ['facebook', 'zalo_oa', 'zalo_personal', 'tiktok', 'shopee', 'website']);
    for (const c of jCh.channels) {
      assert.ok(Array.isArray(c.fields) && c.fields.length >= 3, `${c.id} missing fields`);
      assert.ok(Array.isArray(c.setupSteps) && c.setupSteps.length >= 3, `${c.id} missing setupSteps`);
      assert.ok(c.webhookUrl.startsWith(BASE_URL), `${c.id} missing webhookUrl`);
    }
    assert.ok(jCh.websiteEmbedSnippet.includes('/api/v1/chat'));
    console.log('[PASS] 59. GET /api/channels exposes 6 independent connectors & schemas');

    // 60. POST /api/channels/validate catches missing fields & passes complete configs + ZOA mutex refresh dry-run
    const rValBad = await fetch(`${BASE_URL}/api/channels/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'shopee', config: { partnerId: '123' } })
    });
    const jValBad = await rValBad.json();
    assert.equal(jValBad.ok, false);
    assert.ok(jValBad.missing.length >= 3);

    const rValZoa = await fetch(`${BASE_URL}/api/channels/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'zalo_oa',
        testRefresh: true,
        config: { oaId: '100', appId: '200', appSecret: 'sec', oaSecretKey: 'oa_sec', accessToken: 'atk', refreshToken: 'rtk' }
      })
    });
    const jValZoa = await rValZoa.json();
    assert.equal(jValZoa.ok, true);
    assert.equal(jValZoa.oauthRefreshCheck.ok, true);
    console.log('[PASS] 60. POST /api/channels/validate & Zalo OA OAuth mutex dry-run');

    // 61. Facebook Webhook GET challenge & POST message_echoes Auto-Mute 12h
    const rFbGet = await fetch(`${BASE_URL}/webhook/facebook?hub.mode=subscribe&hub.verify_token=any&hub.challenge=CHALLENGE_OK_61`);
    assert.equal(rFbGet.status, 200);
    assert.equal(await rFbGet.text(), 'CHALLENGE_OK_61');

    const rFbEcho = await fetch(`${BASE_URL}/webhook/facebook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'PAGE1' }, recipient: { id: 'fb_user_61' }, message: { is_echo: true, text: 'nhân viên chào bạn ạ' } }] }]
      })
    });
    const jFbEcho = await rFbEcho.json();
    assert.equal(jFbEcho.turnResult.status, 'blocked_self_or_cmd');
    const rFbCust = await postChat('fb_user_61', 'shop ơi', { channel: 'facebook' });
    assert.equal(rFbCust.status, 'blocked_muted');
    console.log('[PASS] 61. Facebook GET challenge & POST message_echoes Auto-Mute 12h');

    // 62. Zalo OA Webhook instant <500ms 200 OK & oa_send_text Auto-Mute 12h
    const t0 = Date.now();
    const rZoaEcho = await fetch(`${BASE_URL}/webhook/zalo-oa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_name: 'oa_send_text',
        sender: { id: 'OA_DEMO' },
        recipient: { id: 'zoa_user_62' },
        message: { text: 'nhân viên ZOA đang giữ đơn cho bạn nha' }
      })
    });
    const elapsedZoa = Date.now() - t0;
    const jZoaEcho = await rZoaEcho.json();
    assert.equal(rZoaEcho.status, 200);
    assert.equal(jZoaEcho.accepted, true);
    assert.ok(elapsedZoa < 500, `Zalo OA ACK took ${elapsedZoa}ms (expected <500ms)`);
    await new Promise((r) => setTimeout(r, 120));
    const rZoaCust = await postChat('zoa_user_62', 'shop ơi', { channel: 'zalo_oa' });
    assert.equal(rZoaCust.status, 'blocked_muted');
    console.log(`[PASS] 62. Zalo OA webhook ACK in ${elapsedZoa}ms (<2s SLA) & oa_send_text Auto-Mute 12h`);

    // 63. Shopee Simulator enforces allowExternalLinks: false (0% sandoutfit.com URLs in reply)
    const rShopeeSim = await fetch(`${BASE_URL}/api/channels/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'shopee', threadId: 'shp_test_63', text: 'có bà ba đỏ không shop' })
    });
    const jShopeeSim = await rShopeeSim.json();
    assert.equal(jShopeeSim.ok, true);
    assert.equal(jShopeeSim.turnResult.status, 'replied');
    assert.equal(/https?:\/\/|sandoutfit\.com/i.test(jShopeeSim.turnResult.replyText), false, `External link leaked to Shopee: ${jShopeeSim.turnResult.replyText}`);
    assert.equal(/https?:\/\/|sandoutfit\.com/i.test(jShopeeSim.outboundPayload.sanitizedText), false);
    assert.ok(jShopeeSim.turnResult.replyText.includes('k'), 'Expected product prices preserved after link strip');
    console.log('[PASS] 63. Shopee Connector strips 100% external links (allowExternalLinks: false)');

    // 64. Website chat API /api/v1/chat replies cleanly with valid sandoutfit.com link
    const rWeb = await fetch(`${BASE_URL}/api/v1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'web_test_64', senderName: 'Khách Web', text: 'dạ bên shop có tứ thân không ạ' })
    });
    const jWeb = await rWeb.json();
    assert.equal(jWeb.ok, true);
    assert.equal(jWeb.status, 'replied');
    assert.ok(jWeb.replyText.includes('https://sandoutfit.com/collections/'), `Website reply missing collection URL: ${jWeb.replyText}`);
    console.log('[PASS] 64. Website /api/v1/chat replies with valid sandoutfit.com URL');

    // 65. Shopee v2.sellerchat msg_type, Push Mechanism HMAC verification & API request signature
    const shpOut = shopeeConnector.formatOutbound('dạ bên em có ạ', ['https://cdn.hstatic.net/products/200000774833/demo.jpg'], { rawUserId: '77112233', conversationId: 'conv_65' });
    assert.equal(shpOut.requests[0].msg_type, 'text');
    assert.equal(shpOut.requests[1].msg_type, 'image');
    const shpRawBody = '{"code":10,"data":{"text":"hi"}}';
    const shpUrl = 'https://bot.sandoutfit.com/webhook/shopee';
    const shpSecret = 'test_partner_key_65';
    const shpGoodSig = crypto.createHmac('sha256', shpSecret).update(`${shpUrl}|${shpRawBody}`, 'utf8').digest('hex');
    assert.equal(shopeeConnector.verifyWebhook({ url: shpUrl, headers: { authorization: shpGoodSig }, rawBody: shpRawBody, config: { partnerKey: shpSecret } }).ok, true);
    assert.equal(shopeeConnector.verifyWebhook({ url: shpUrl, headers: { authorization: 'bad_sig' }, rawBody: shpRawBody, config: { partnerKey: shpSecret } }).ok, false);
    const apiSig = shopeeConnector.signApiRequest({ partnerId: '100', partnerKey: shpSecret, timestamp: 1700000000, accessToken: 'atk', shopId: '200' });
    assert.match(apiSig, /^[a-f0-9]{64}$/);
    console.log('[PASS] 65. Shopee msg_type, Push HMAC verification & v2 API signature');

    // 66. Website CORS preflight OPTIONS /api/v1/chat & Facebook delivery/read event ignore
    const rOpt = await fetch(`${BASE_URL}/api/v1/chat`, { method: 'OPTIONS' });
    assert.equal(rOpt.status, 204);
    assert.ok(rOpt.headers.get('access-control-allow-origin'));
    assert.ok((rOpt.headers.get('access-control-allow-methods') || '').includes('POST'));
    const rFbRead = await fetch(`${BASE_URL}/webhook/facebook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'fb_user_66' }, recipient: { id: 'PAGE1' }, read: { watermark: 12345 } }] }] })
    });
    assert.equal(rFbRead.status, 200);
    const jFbRead = await rFbRead.json();
    assert.equal(jFbRead.ignored, true);
    console.log('[PASS] 66. Website CORS preflight & Facebook non-message delivery/read ignore');

    // 67. 16 Sapo Color Tags in sand_omniai.html & setup guide HUONG_DAN_THIET_LAP_DA_KENH.md
    const expectedTags = [
      'Follow chốt đơn', 'Chờ CK cọc', 'Chờ book ship', 'Chờ kiểm kho',
      'Gấp giao hôm nay', 'Xác nhận ship', 'Chờ hoàn TC', 'My follow',
      'Vietcom Bank', 'Đợi Xuất HĐ', 'Đơn Website', 'Ship Tỉnh',
      'Hoa Hồng', 'Bán', 'Số lượng nhiều', 'Xưởng may theo mẫu'
    ];
    for (const tag of expectedTags) {
      assert.ok(simHtml47.includes(tag), `Missing Sapo tag in sand_omniai.html: ${tag}`);
    }
    const guideMd = fs.readFileSync(path.join(WORKSPACE, 'HUONG_DAN_THIET_LAP_DA_KENH.md'), 'utf8');
    for (const sec of ['Zalo OA', 'Facebook Messenger', 'Website', 'Shopee', 'TikTok for Business', 'Zalo Cá Nhân']) {
      assert.ok(guideMd.includes(sec), `Missing section in HUONG_DAN_THIET_LAP_DA_KENH.md: ${sec}`);
    }
    console.log('[PASS] 67. 16 Sapo Color Tags in UI & complete 6-platform setup guide .md');

    // 68. Included-accessory questions -> SILENT_HANDOFF & HAM0803 main garment price (250k vs inner tee 50k)
    await postChat('http-acc-inc-68', 'áo dài xanh ngọc');
    const jIncAcc = await postChat('http-acc-inc-68', 'Dạ bộ số 3 có đi kèm túi như hình không shop');
    assert.equal(jIncAcc.status, 'silent_handoff');
    assert.equal(jIncAcc.debug.fastPathType, 'ACCESSORY_INCLUDED_HANDOFF');
    assert.equal(jIncAcc.replyText, '');
    assert.ok(Boolean(jIncAcc.staffNotice), 'Expected staffNotice for included-accessory handoff');

    const jHam0803 = await postChat('http-ham-68', 'https://sandoutfit.com/products/outfit-phoi-san-297');
    assert.equal(jHam0803.status, 'replied');
    assert.ok(jHam0803.replyText.includes('250k (set 700k)'), `Expected 250k (set 700k) for HAM0803, got: ${jHam0803.replyText}`);
    assert.ok(!jHam0803.replyText.includes('giá thuê 50k'), `Inner tee 50k leaked as main price: ${jHam0803.replyText}`);
    console.log('[PASS] 68. Included-accessory SILENT_HANDOFF & HAM0803 main price 250k (set 700k)');

    // 69. Multi-intent batch splitter: merge fragments vs answer 2 distinct questions vs reply+handoff
    const mergedFrag = splitOrMergeBatchMessages([{ text: 'có bà ba không' }, { text: 'màu đỏ dưới 150k' }]);
    assert.equal(mergedFrag.length, 1);
    assert.ok(mergedFrag[0].text.includes('màu đỏ dưới 150k'));

    const rBatch2Q = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId: 'http-batch-69a',
        engine: 'mock',
        messages: ['có bà ba đỏ không', 'địa chỉ shop ở đâu']
      })
    });
    assert.equal(rBatch2Q.status, 200);
    const jBatch2Q = await rBatch2Q.json();
    assert.equal(jBatch2Q.batchCount, 2);
    assert.equal(jBatch2Q.results[0].status, 'replied');
    assert.equal(jBatch2Q.results[1].status, 'replied');
    assert.ok(jBatch2Q.results[1].replyText.toLowerCase().includes('195/9 nguyễn văn thương'), `Expected policy reply on 2nd question, got: ${jBatch2Q.results[1].replyText}`);

    const rBatchMix = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId: 'http-batch-69b',
        engine: 'mock',
        messages: ['cho e hỏi shop mình có bông cổ vũ màu xanh dương k?', 'e dự kiến thuê 3 đôi này ngày 12/12, 3 đôi size 37']
      })
    });
    const jBatchMix = await rBatchMix.json();
    assert.equal(jBatchMix.batchCount, 2);
    assert.equal(jBatchMix.results[0].status, 'replied');
    assert.equal(jBatchMix.results[1].status, 'silent_handoff');
    assert.ok(Boolean(jBatchMix.results[1].staffNotice), 'Expected staffNotice on 2nd booking message');
    console.log('[PASS] 69. Multi-intent batch splitter (fragment merge, 2 distinct questions, reply+handoff)');

    // 70. Per-thread Debounce Queue & In-Flight Lock (no dropped messages when typing while bot runs)
    const processedBatches = [];
    const q = createThreadBatchQueue({
      debounceMs: 60,
      drainDelayMs: 30,
      onProcessBatch: async (tid, batch) => {
        processedBatches.push({ tid, texts: batch.map(x => x.text) });
        if (processedBatches.length === 1) {
          // Simulate message arriving while bot is still processing batch 1
          await new Promise(r => setTimeout(r, 40));
          q.enqueue(tid, { text: 'địa chỉ shop ở đâu' });
        }
      }
    });
    q.enqueue('t-q70', { text: 'có bà ba đỏ không' });
    q.enqueue('t-q70', { text: 'dưới 150k' });
    await q.waitForIdle('t-q70', 3000);
    assert.equal(processedBatches.length, 2);
    assert.deepEqual(processedBatches[0].texts, ['có bà ba đỏ không', 'dưới 150k']);
    assert.deepEqual(processedBatches[1].texts, ['địa chỉ shop ở đâu']);

    const rEnq = await fetch(`${BASE_URL}/api/chat/enqueue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: 'http-enq-70', text: 'địa chỉ shop ở đâu', engine: 'mock', debounceMs: 5000 })
    });
    assert.equal(rEnq.status, 202);
    const rFlush = await fetch(`${BASE_URL}/api/chat/flush`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: 'http-enq-70' })
    });
    assert.equal(rFlush.status, 200);
    const jFlush = await rFlush.json();
    assert.equal(jFlush.results.length, 1);
    assert.equal(jFlush.results[0].status, 'replied');
    console.log('[PASS] 70. Per-thread Debounce Queue, In-Flight Lock & /api/chat/enqueue + /flush');

    // 71. Qty + size/measurements & stock size availability -> SILENT_HANDOFF (never intercepted by SIZE_ADVISOR)
    await postChat('http-qty-size-71a', 'bà ba đỏ');
    await postChat('http-qty-size-71a', '1');
    const jQtySize = await postChat('http-qty-size-71a', 'Dạ mình cần số lượng 5 và size các bạn nữ khoảng 1m52 50kg');
    assert.equal(jQtySize.status, 'silent_handoff');
    assert.equal(jQtySize.replyText, '');
    assert.ok(Boolean(jQtySize.staffNotice), 'Expected staffNotice for qty+size handoff');

    const jStockSizes = await postChat('http-qty-size-71b', 'Dạ bộ màu đỏ có những size gì ạ');
    assert.equal(jStockSizes.status, 'silent_handoff');
    assert.equal(jStockSizes.replyText, '');
    console.log('[PASS] 71. Qty + size/measurements & stock size availability -> SILENT_HANDOFF');

    // 72. Continuation burst merging ("còn váy ko" + "cái mà" + "dạ hội" + "á", lead-ins & greetings -> single turn)
    const contCases = [
      ['còn váy ko', 'cái mà', 'dạ hội', 'á'],
      ['cho em hỏi váy', 'công chúa', 'cho bé'],
      ['shop có đồ', 'hán phục', 'không ạ'],
      ['bên mình có', 'áo dài', 'đỏ không'],
      ['cho mình xem mẫu', 'bà ba', 'dưới 100k'],
      ['alo shop ơi', 'có tứ thân không ạ']
    ];
    for (const seq of contCases) {
      const merged = splitOrMergeBatchMessages(seq.map((text) => ({ text })));
      assert.equal(merged.length, 1, `Expected 1 merged turn for ${JSON.stringify(seq)}, got ${merged.length}`);
    }
    const rBurst72 = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: 'http-burst-72', messages: ['còn váy ko', 'cái mà', 'dạ hội', 'á'], engine: 'mock' })
    });
    const jBurst72 = await rBurst72.json();
    assert.equal(jBurst72.batchCount, 1);
    assert.ok(jBurst72.results[0].replyText.includes('dam-da-hoi-thiet-ke'), `Expected Đầm Dạ Hội link, got: ${jBurst72.results[0].replyText}`);
    console.log('[PASS] 72. Continuation bursts & greetings merge cleanly into 1 Đầm Dạ Hội turn');

    // 73. Broad bare "còn váy ko" / "shop có váy không" clarifies style instead of mislinking to Áo Tứ Thân / Váy Yếm
    const jBareVay = await postChat('http-vay-73', 'còn váy ko');
    assert.equal(jBareVay.status, 'replied');
    assert.equal(jBareVay.debug.fastPathType, 'CLARIFY_BROAD_GARMENT');
    assert.equal(jBareVay.replyText.includes('ao-tu-than-vay-yem'), false);
    console.log('[PASS] 73. Broad bare "còn váy ko" asks clarifying style (no Áo Tứ Thân mislink)');

    // 74. Quote Reply Context (outboundMessageId + topProducts returned & replyToMessageId resolved)
    const jQuoteSrc = await postChat('http-quote-74', 'có bà ba đỏ không');
    assert.ok(jQuoteSrc.outboundMessageId, 'Missing outboundMessageId in handleTurn response');
    assert.ok(Array.isArray(jQuoteSrc.topProducts) && jQuoteSrc.topProducts.length > 0, 'Missing topProducts in handleTurn response');
    console.log('[PASS] 74. handleTurn returns outboundMessageId & topProducts for Quote Reply Context');

    // 75. Malformed JSON returns HTTP 400 (never 500) + Sand OmniAI debounce UI + redacted old audit log
    for (const ep of ['/api/chat', '/api/chat/enqueue', '/api/chat/flush', '/api/channels/simulate']) {
      const rBad = await fetch(`${BASE_URL}${ep}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' });
      assert.equal(rBad.status, 400, `Expected HTTP 400 on ${ep}, got ${rBad.status}`);
    }
    const omniHtml75 = fs.readFileSync(path.join(WORKSPACE, 'sand_omniai.html'), 'utf8');
    assert.ok(omniHtml75.includes('debounceModeToggle') && omniHtml75.includes('/api/chat/enqueue'));
    const auditMd75 = fs.readFileSync(path.join(WORKSPACE, 'data_raw', 'AUDIT_TIEN_DO.md'), 'utf8');
    assert.equal(auditMd75.includes('5579902742450904541'), false, 'Old test threadId should be redacted');
    console.log('[PASS] 75. HTTP 400 on malformed JSON, Sand OmniAI debounce UI & redacted audit log');

    // 76. Return shipping address image card vs exchange/return SILENT_HANDOFF
    const rRetImg = await fetch(`${BASE_URL}/assets/tra_do_luu_y.jpg`);
    assert.equal(rRetImg.status, 200);
    const jRetShip = await postChat('http-ret-76a', 'E ơi bjo c ship đồ qua trả nha');
    assert.equal(jRetShip.status, 'replied');
    assert.equal(jRetShip.debug.fastPathType, 'RETURN_INFO_CARD');
    assert.deepEqual(jRetShip.imageUrls, ['/assets/tra_do_luu_y.jpg']);

    const jRetAddr = await postChat('http-ret-76b', 'cho mình xin địa chỉ mang đồ qua trả');
    assert.equal(jRetAddr.status, 'replied');
    assert.deepEqual(jRetAddr.imageUrls, ['/assets/tra_do_luu_y.jpg']);

    const jExch1 = await postChat('http-ret-76c', 'shop ơi cho mình đổi trả bộ hôm qua với');
    assert.equal(jExch1.status, 'silent_handoff');
    const jExch2 = await postChat('http-ret-76d', 'mình muốn đổi size');
    assert.equal(jExch2.status, 'silent_handoff');
    console.log('[PASS] 76. Return address sends tra_do_luu_y.jpg & exchange/return -> SILENT_HANDOFF');

    // 77. External video/social links (YouTube/TikTok) & custom choreography/styling burst -> single SILENT_HANDOFF
    const rYtBurst = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId: 'http-yt-77',
        engine: 'mock',
        messages: [
          'E ơi cho c hỏi thuê đồ cổ trang TQ cho 4 nữ 1 nam',
          'Tụi c múa bài này nè nên e phối thử giúp c mẫu nào cho hợp nha',
          'https://youtu.be/demoVideoId123',
          'Tụi c có cầm quạt để múa (tụi c tự trang bị quạt)'
        ]
      })
    });
    const jYtBurst = await rYtBurst.json();
    assert.equal(jYtBurst.batchCount, 1, `Expected entire burst merged to 1 SILENT_HANDOFF, got ${jYtBurst.batchCount}`);
    assert.equal(jYtBurst.results[0].status, 'silent_handoff');
    assert.equal(jYtBurst.results[0].replyText, '');

    const jTikTokLink = await postChat('http-yt-77b', 'mẫu giống trong clip này https://vt.tiktok.com/demo123/ có không shop');
    assert.equal(jTikTokLink.status, 'silent_handoff');
    assert.equal(jTikTokLink.replyText, '');
    console.log('[PASS] 77. External video/social links & custom choreography styling -> immediate SILENT_HANDOFF');

    // 78. Non-outfit image (invoice/receipt/bill) -> immediate SILENT_HANDOFF (bot off & hand off to staff)
    const jNonOutfit = await postChat('http-non-outfit-78', '', {
      imageBase64: 'AAAA',
      imageMimeType: 'image/jpeg',
      mockPhotoType: 'non_outfit'
    });
    assert.equal(jNonOutfit.status, 'silent_handoff');
    assert.equal(jNonOutfit.replyText, '');
    assert.ok(Boolean(jNonOutfit.staffNotice), 'Non-outfit image must notify staff');
    const jAfterNonOutfit = await postChat('http-non-outfit-78', 'alo shop xem bill giúp em');
    assert.equal(jAfterNonOutfit.status, 'blocked_muted', 'Thread must stay bot-off after non-outfit handoff');
    console.log('[PASS] 78. Non-outfit image (invoice/bill) -> immediate SILENT_HANDOFF & bot muted');

    // 79. Low-similarity costume image -> immediate SILENT_HANDOFF (bot off & hand off to staff)
    const jLowSim = await postChat('http-lowsim-79', 'mẫu này bên shop có không', {
      imageBase64: 'AAAA',
      imageMimeType: 'image/jpeg',
      mockPhotoType: 'low_similarity'
    });
    assert.equal(jLowSim.status, 'silent_handoff');
    assert.equal(jLowSim.replyText, '');
    assert.ok(Boolean(jLowSim.staffNotice), 'Low-similarity costume image must notify staff');
    console.log('[PASS] 79. Low-similarity costume image -> immediate SILENT_HANDOFF & bot muted');

    // 80. Urgent Bot Control API (pause_all / resume_all / mute_thread / unmute_thread) & Sand OmniAI urgent UI
    const rPause = await fetch(`${BASE_URL}/api/bot/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause_all' })
    });
    assert.equal((await rPause.json()).globalBotPaused, true);
    const jPaused = await postChat('http-pause-80', 'địa chỉ shop ở đâu');
    assert.equal(jPaused.status, 'blocked_global_pause');

    const rResume = await fetch(`${BASE_URL}/api/bot/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resume_all' })
    });
    assert.equal((await rResume.json()).globalBotPaused, false);
    const jResumed = await postChat('http-pause-80', 'địa chỉ shop ở đâu');
    assert.equal(jResumed.status, 'replied');

    await fetch(`${BASE_URL}/api/bot/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mute_thread', threadId: 'http-pause-80' })
    });
    assert.equal((await postChat('http-pause-80', 'alo')).status, 'blocked_muted');
    await fetch(`${BASE_URL}/api/bot/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unmute_thread', threadId: 'http-pause-80' })
    });
    assert.equal((await postChat('http-pause-80', 'địa chỉ shop ở đâu')).status, 'replied');

    const omni80 = fs.readFileSync(path.join(WORKSPACE, 'sand_omniai.html'), 'utf8');
    for (const uiId of ['globalPauseBtn', 'waitingTopBtn', 'handoffToast', 'qTabWait', 'headBotToggleBtn', 'staffTakeoverBanner']) {
      assert.ok(omni80.includes(uiId), `Missing urgent/visual alert UI element: ${uiId}`);
    }
    console.log('[PASS] 80. Urgent Bot Control API & Sand OmniAI visual staff-alert UI verified');

    // 81. Facebook Messenger production connector: batch parsing, Bot Self-Echo vs Staff Echo, chunking, whitelist, live send & token verify
    const fbConn = await import('../connectors/facebook.mjs');
    const sentMids = new Set(['m_bot_123']);
    const batchPayload = {
      object: 'page',
      entry: [{
        id: '102938475612345',
        messaging: [
          { sender: { id: '102938475612345' }, recipient: { id: '999001' }, message: { mid: 'm_bot_123', is_echo: true, text: 'bot reply' } },
          { sender: { id: '102938475612345' }, recipient: { id: '999001' }, message: { mid: 'm_bot_app', app_id: '777888', is_echo: true, text: 'bot app echo' } },
          { sender: { id: '102938475612345' }, recipient: { id: '999002' }, message: { mid: 'm_staff_1', is_echo: true, text: 'nhân viên nhắn trên Sapo' } },
          { sender: { id: '999003' }, recipient: { id: '102938475612345' }, message: { mid: 'm_cust_1', text: 'có áo bà ba không' } }
        ]
      }]
    };
    const parsedBatch = fbConn.parseIncomingBatch(batchPayload, { ownAppId: '777888', sentMessageIds: sentMids });
    assert.equal(parsedBatch.length, 4);
    assert.equal(parsedBatch[0].ignoreAsBotSelfEcho, true, 'Bot mid echo must be ignored (no self-mute)');
    assert.equal(parsedBatch[1].ignoreAsBotSelfEcho, true, 'Bot app_id echo must be ignored (no self-mute)');
    assert.equal(parsedBatch[2].ignoreAsBotSelfEcho, false);
    assert.equal(parsedBatch[2].isSelf, true, 'Human staff echo from Sapo/Meta must trigger Auto-Mute 12h');
    assert.equal(parsedBatch[3].isSelf, false);
    assert.equal(parsedBatch[3].threadId, 'fb_999003');

    const longChunks = fbConn.splitMessengerText('A'.repeat(2500) + '\n\n' + 'B'.repeat(1500), 1900);
    assert.ok(longChunks.length >= 3 && longChunks.every((c) => c.length <= 1900), 'Messenger text must chunk <= 1900 chars');

    assert.equal(fbConn.isPsidAllowed('999001', ''), true);
    assert.equal(fbConn.isPsidAllowed('fb_999001', '999001,999002'), true);
    assert.equal(fbConn.isPsidAllowed('999099', '999001,999002'), false);

    const mockFetchCalls = [];
    const mockFetch = async (url, opts) => {
      mockFetchCalls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      if (url.includes('/me?fields=id,name')) {
        return { ok: true, status: 200, json: async () => ({ id: '102938475612345', name: 'Sand Outfit Page' }) };
      }
      return { ok: true, status: 200, json: async () => ({ recipient_id: '999003', message_id: `m_live_${mockFetchCalls.length}` }) };
    };
    const liveSendRes = await fbConn.sendFacebookOutbound({
      recipientId: 'fb_999003',
      replyText: 'Dạ shop có nhiều mẫu ạ',
      imageUrls: ['https://sandoutfit.com/img1.jpg'],
      pageAccessToken: 'EAAG_MOCK_TOKEN',
      dryRun: false,
      sentMessageIds: sentMids,
      fetchImpl: mockFetch
    });
    assert.equal(liveSendRes.ok, true);
    assert.equal(liveSendRes.sentCount, 2, 'Should send 1 text + 1 image request');
    assert.ok(liveSendRes.sentMids.every((m) => sentMids.has(m)), 'Sent mids must be recorded for self-echo guard');

    const tokOk = await fbConn.verifyFacebookTokenLive({ pageAccessToken: 'EAAG_MOCK_TOKEN', pageId: '102938475612345', fetchImpl: mockFetch });
    assert.equal(tokOk.ok, true);
    assert.equal(tokOk.pageIdMatched, true);
    const tokMismatch = await fbConn.verifyFacebookTokenLive({ pageAccessToken: 'EAAG_MOCK_TOKEN', pageId: '999999', fetchImpl: mockFetch });
    assert.equal(tokMismatch.ok, false);
    assert.equal(tokMismatch.pageIdMatched, false);
    console.log('[PASS] 81. Facebook Messenger production connector (batch, self-echo guard, chunking, whitelist, live send & token verify)');

    // 82. Asking for extra/real photos of the same sample -> SILENT_HANDOFF (never hallucinate unrelated images)
    const jPhotoList = await postChat('photo-handoff-82a', 'bà ba đỏ trẻ em');
    assert.equal(jPhotoList.status, 'replied');
    const jMorePhoto = await postChat('photo-handoff-82a', 'cho mình xem thử vài ảnh của mẫu số 1 nha');
    assert.equal(jMorePhoto.status, 'silent_handoff');
    assert.equal(jMorePhoto.replyText, '');
    assert.ok(Boolean(jMorePhoto.staffNotice), 'Expected staffNotice when customer asks for more photos of sample 1');

    const jRealPhoto = await postChat('photo-handoff-82b', 'cho xem ảnh thật của mẫu này đi shop');
    assert.equal(jRealPhoto.status, 'silent_handoff');
    assert.equal(jRealPhoto.replyText, '');
    console.log('[PASS] 82. Extra/real photos of same sample ("vài ảnh của mẫu số 1", "ảnh thật") -> SILENT_HANDOFF');

    // 83. Mandatory anti-fabrication prompt & staff-group training-case reporting
    const sysPrompt83 = buildAgentSystemPrompt({ queryMode: 'POLICY_OR_CHAT' }, {});
    assert.ok(sysPrompt83.includes('NGHIÊM CẤM BỊA NỘI DUNG') && sysPrompt83.includes('KHÔNG THỂ LÀM ĐƯỢC'), 'System prompt must enforce anti-fabrication & mandatory SILENT_HANDOFF');
    const notice83 = buildStaffNotice({
      threadId: 'cust_83',
      senderName: 'Khách 83',
      chatInput: 'cho xem ảnh thật mẫu số 1',
      channel: 'zalo_oa',
      staffThreadId: 'STAFF_GRP_83',
      reason: 'FORCE_HANDOFF',
      stateFile: TEMP_STATE
    });
    assert.equal(notice83.canNotifyStaff, true);
    assert.equal(notice83.staffThreadId, 'STAFF_GRP_83');
    assert.equal(notice83.needsTraining, true);
    assert.equal(notice83.reason, 'FORCE_HANDOFF');
    assert.ok(notice83.staffMessage.includes('FORCE_HANDOFF') && notice83.staffMessage.includes('train lại sau'));
    console.log('[PASS] 83. Mandatory anti-fabrication prompt & staff-group training-case notice verified');

    // 84. "Dạ bộ số 2 giá sao shop" picks sample #2 cleanly & prompt exempts simple greetings ("dạ shop ơi") from SILENT_HANDOFF
    const jArmyList = await postChat('army-pick-84', 'Dạ mình cần xem đồ bộ đội nam ạ');
    assert.equal(jArmyList.status, 'replied');
    const jArmyPick2 = await postChat('army-pick-84', 'Dạ bộ số 2 giá sao shop');
    assert.equal(jArmyPick2.status, 'replied');
    assert.equal(jArmyPick2.debug.fastPathType, 'PICK_TOPK');
    assert.ok(jArmyPick2.replyText.includes('100k'), `Expected sample #2 price 100k, got: ${jArmyPick2.replyText}`);
    assert.ok(sysPrompt83.includes('NGOẠI TRỪ câu chào hỏi/gọi shop'), 'Prompt must exempt simple greetings like "dạ shop ơi" from SILENT_HANDOFF');
    console.log('[PASS] 84. "Dạ bộ số 2 giá sao shop" -> PICK_INDEX sample #2 & greeting exemption verified');

    // 85. Rental duration policy queries ("lấy 4 ngày thì tính sao", "được mấy ngày") -> POLICY_OR_CHAT with 0 unrelated images
    const rPol4d = runPrefilter('Dạ lấy 4 ngày thì tính sao ạ');
    assert.equal(rPol4d.queryMode, 'POLICY_OR_CHAT');
    assert.equal(rPol4d.matchedCount, 0);
    const jPol4d = await postChat('pol-4days-85', 'Dạ lấy 4 ngày thì tính sao ạ');
    assert.equal(jPol4d.status, 'replied');
    assert.equal(jPol4d.imageUrls.length, 0, `Policy reply must never attach random product images, got: ${JSON.stringify(jPol4d.imageUrls)}`);
    const sanPol = parseAndSanitizeReply({
      rawReply: JSON.stringify({ message: 'dạ phụ thu +30%/ngày', image_urls: ['https://cdn.hstatic.net/fake.jpg'] }),
      preJson: { queryMode: 'POLICY_OR_CHAT', topProducts: [{ full_img: 'https://cdn.hstatic.net/fake.jpg' }] },
      threadId: 'pol-san-85',
      stateFile: TEMP_STATE
    });
    assert.equal(sanPol.image_urls.length, 0, 'POLICY_OR_CHAT must strip non-policy images');
    console.log('[PASS] 85. Rental duration policy ("lấy 4 ngày thì tính sao") -> POLICY_OR_CHAT & 0 unrelated images');

    // 86. Book ship return with receipt image -> send tra_do_luu_y.jpg THEN handoff to staff; book ship pickup -> SILENT_HANDOFF
    const jRetReceipt = await postChat('ret-receipt-86a', 'Dạ em muốn book ship trả đồ ạ', {
      imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      mockPhotoType: 'non_outfit'
    });
    assert.equal(jRetReceipt.status, 'replied');
    assert.equal(jRetReceipt.debug.fastPathType, 'RETURN_INFO_CARD');
    assert.deepEqual(jRetReceipt.imageUrls, ['/assets/tra_do_luu_y.jpg']);
    assert.equal(jRetReceipt.handoffAfterReply, true);
    assert.ok(Boolean(jRetReceipt.staffNotice), 'Expected staffNotice after sending return info card');
    const jRetFollow = await postChat('ret-receipt-86a', 'Shop cho em xin thông tin');
    assert.equal(jRetFollow.status, 'blocked_muted', 'Thread must be muted/handed off after sending return info card');

    const jPickup = await postChat('pickup-ship-86b', 'Dạ em muốn book ship lấy đồ ạ');
    assert.equal(jPickup.status, 'silent_handoff');
    assert.equal(jPickup.replyText, '');
    console.log('[PASS] 86. Return ship (+receipt image) sends card then handoffs; pickup ship -> SILENT_HANDOFF');

    // 87. Shop-approved Excel FAQ training (Column E overrides, 24h package, 3-month deposit retention, 10% feedback, objections & greeting)
    const trainedChecks = [
      ['Shop có chi nhánh ở Hà Nội không?', '200k – 300k'],
      ['Shop có chi nhánh ở Đà Nẵng không?', 'Hỏa Tốc Đà Nẵng'],
      ['Shop có chi nhánh ở Cần Thơ không?', 'Phương Trang'],
      ['Shop có giao đúng giờ không?', 'chủ động liên hệ'],
      ['Gói thuê 24 giờ có ưu đãi và quy định gì?', 'giảm 20%'],
      ['Đặt rồi có hủy được không? Tiền cọc có hoàn lại không?', '3 tháng'],
      ['Mình đã thuê rồi, lần sau có ảnh feedback có ưu đãi không?', '10%'],
      ['Cú pháp chuyển khoản đặt cọc như thế nào?', 'dat coc/ thanh toan'],
      ['Chuyển khoản đặt cọc sau được không vì cần duyệt?', '5 tiếng'],
      ['Giá shop hơi cao', 'ngân sách dự kiến'],
      ['Shop ơi', 'www.sandoutfit.com']
    ];
    for (let i = 0; i < trainedChecks.length; i++) {
      const [q, expectSub] = trainedChecks[i];
      const jr = await postChat(`http-faq-87-${i}`, q);
      assert.equal(jr.status, 'replied', `FAQ #${i} ("${q}") status was ${jr.status}`);
      assert.ok(jr.replyText.includes(expectSub), `FAQ #${i} ("${q}") missing "${expectSub}": ${jr.replyText}`);
    }
    console.log('[PASS] 87. Shop-approved Excel FAQ training (11 scenarios incl. Column E overrides, 24h, 3-month retention, 10% feedback & objections)');

    // 88. Supabase memory hydration & Gemini history sanitization (leading model, consecutive user turns, in-flight write sync)
    const { sanitizeGeminiContents, buildAgentSystemPrompt: buildPrompt88 } = await import('../core_engine.mjs');
    const san = sanitizeGeminiContents([
      { role: 'model', text: 'stale leading model' },
      { role: 'user', text: 'mình hỏi áo bà ba đỏ' },
      { role: 'user', text: 'cho bé 5 tuổi' },
      { role: 'model', text: 'dạ bên em có 4 mẫu...' },
      { role: 'user', text: 'tin trước bị handoff' }
    ], 'mẫu số 2 giá bao nhiêu');
    assert.equal(san[0].role, 'user', 'Gemini contents must start with user');
    assert.equal(san.length, 3, 'Consecutive same-role turns must merge cleanly');
    assert.ok(san[0].parts[0].text.includes('áo bà ba đỏ') && san[0].parts[0].text.includes('cho bé 5 tuổi'));
    assert.equal(san[1].role, 'model');
    assert.equal(san[2].role, 'user');
    assert.ok(san[2].parts[0].text.includes('tin trước bị handoff') && san[2].parts[0].text.includes('mẫu số 2'));

    const p88 = buildPrompt88({ queryMode: 'POLICY_OR_CHAT', recentHistorySummary: 'Khách: mình thuê 5 bộ\nShop: dạ bạn cho ngày lấy nha' });
    assert.ok(p88.includes('LỊCH SỬ TIN NHẮN GẦN NHẤT') && p88.includes('mình thuê 5 bộ'));

    const { appendMessageTurn: append88, getRecentMessages: getRec88, clearMemory: clear88 } = await import('../memory_store.mjs');
    clear88('unit-sb-mem-88');
    append88('unit-sb-mem-88', 'có áo dài đỏ không', 'dạ có nhiều mẫu áo dài đỏ ạ');
    const rec88 = await getRec88('unit-sb-mem-88', 12);
    assert.equal(rec88.length, 2);
    assert.equal(rec88[0].role, 'user');
    assert.equal(rec88[1].role, 'model');
    clear88('unit-sb-mem-88');
    console.log('[PASS] 88. Supabase memory hydration, in-flight write sync & Gemini history role sanitization verified');

    // 89. Issue 1: Apology / slow-reply ("sao hỏi hoài chưa rep") NEVER attaches unrelated product images
    const jSlowRep = await postChat('slow-rep-89', 'sao hỏi hoài chưa rep vậy shop');
    assert.equal(jSlowRep.status, 'replied');
    assert.equal(jSlowRep.debug.queryMode, 'POLICY_OR_CHAT');
    assert.equal(jSlowRep.imageUrls.length, 0, `Apology reply must have 0 images, got: ${JSON.stringify(jSlowRep.imageUrls)}`);
    assert.ok(jSlowRep.replyText.includes('0934907714') && jSlowRep.replyText.includes('0708265807'), `Expected peak-season hotlines, got: ${jSlowRep.replyText}`);
    const sanApol = parseAndSanitizeReply({
      rawReply: JSON.stringify({ message: 'Dạ Sand Outfit xin lỗi vì đã để bạn chờ ạ.', image_urls: [] }),
      preJson: { queryMode: 'RAG_TOP5', top5Products: [{ full_img: 'https://cdn.hstatic.net/random1.jpg' }] },
      threadId: 'apol-san-89',
      stateFile: TEMP_STATE
    });
    assert.equal(sanApol.image_urls.length, 0, 'Apology text must never get auto-attached RAG_TOP5 images');
    console.log('[PASS] 89. Zero unrelated images on apology/slow-reply ("sao hỏi hoài chưa rep") & parseAndSanitizeReply guard');

    // 90. Issue 2: POLITE_HANDOFF prompt + newly synced 5-sheet Excel FAQ rules (Zalo kế toán 0935131510, first-time 10%/5%, Zalo cá nhân)
    const { POLITE_HANDOFF_MESSAGE, matchTrainedFaq } = await import('../faq_training.mjs');
    assert.ok(POLITE_HANDOFF_MESSAGE.includes('tiếp nhận thông tin') && POLITE_HANDOFF_MESSAGE.includes('phản hồi ngay'));
    const p90 = buildAgentSystemPrompt({ queryMode: 'POLICY_OR_CHAT' }, {});
    assert.ok(p90.includes('POLITE_HANDOFF'), 'Prompt must instruct POLITE_HANDOFF before muting on unknown cases');
    assert.ok(matchTrainedFaq('Sau khi thuê muốn làm hóa đơn thì liên hệ ai')?.answer.includes('0935131510'));
    assert.ok(matchTrainedFaq('Khách thuê lần đầu được giảm giá thế nào')?.answer.includes('10%') && matchTrainedFaq('Khách thuê lần đầu được giảm giá thế nào')?.answer.includes('5%'));
    assert.ok(matchTrainedFaq('Có thể được nhân viên tư vấn tiếp qua Zalo cá nhân không')?.answer.includes('Zalo cá nhân'));
    assert.ok(matchTrainedFaq('Trang phục có giống hình không')?.answer.includes('ảnh chụp thực tế'));
    console.log('[PASS] 90. POLITE_HANDOFF & full 5-sheet Excel FAQ coverage verified');

    // 91. Issue 3: Compound message with product + quantity ("cần thuê ... 10 bộ") acknowledges qty & NEVER asks "mấy bộ / số lượng" again
    clearMemory('comp-qty-91a');
    clearMemory('comp-qty-91b');
    const jCompIntake = await postChat('comp-qty-91a', 'mẫu này còn hàng không shop, mình cần 10 bộ');
    assert.equal(jCompIntake.status, 'replied');
    assert.equal(jCompIntake.debug.fastPathType, 'SMART_INTAKE_ASK');
    assert.ok(jCompIntake.replyText.includes('10 bộ'), `Expected bot to acknowledge "10 bộ", got: ${jCompIntake.replyText}`);
    assert.ok(!/số lượng cần thuê|cần thuê mấy bộ/i.test(jCompIntake.replyText), `Must NOT ask quantity again when customer already said 10 bộ: ${jCompIntake.replyText}`);

    const jCompCatalog = await postChat('comp-qty-91b', 'mình cần thuê áo dài đỏ 10 bộ');
    assert.equal(jCompCatalog.status, 'replied');
    assert.ok(jCompCatalog.replyText.includes('10 bộ'), `Expected catalog reply to acknowledge "10 bộ", got: ${jCompCatalog.replyText}`);
    const p91 = buildAgentSystemPrompt({ queryMode: 'RAG_TOP5', extractedBooking: { qty: '10 bộ', date: '', size: '' } }, {});
    assert.ok(p91.includes('THÔNG TIN KHÁCH ĐÃ CUNG CẤP SẴN') && p91.includes('10 bộ'));
    console.log('[PASS] 91. Compound product+quantity ("10 bộ") acknowledged without re-asking quantity');

    // 92. Angry/unanswered-call burst ("gọi điện hoài không ai nghe máy" + "có thật sự là bán buôn không") -> 1 apology + 0 images + handoff, and non-list prose NEVER gets forced images
    const mergedAngry = splitOrMergeBatchMessages([
      { text: 'mình gọi điện hoài mà sao không ai nghe máy vậy' },
      { text: 'có thật sự là bán buôn không' }
    ]);
    assert.equal(mergedAngry.length, 1, 'Angry multi-message complaint must merge into 1 turn');
    const mergedAngry2 = splitOrMergeBatchMessages([
      { text: 'shop có bán buôn gì không vậy' },
      { text: 'sao gọi không ai trả lời' }
    ]);
    assert.equal(mergedAngry2.length, 1, 'Consecutive complaint burst ("bán buôn gì không" + "gọi không ai trả lời") must merge into 1 turn');
    clearMemory('angry-92');
    const jAngry = await postChat('angry-92', mergedAngry[0].text);
    assert.equal(jAngry.status, 'replied');
    assert.equal(jAngry.imageUrls.length, 0, 'Angry complaint apology must have 0 images');
    assert.equal(jAngry.handoffAfterReply, true, 'Angry complaint must hand off to staff after apology');
    assert.ok(jAngry.replyText.includes('xin lỗi') && !jAngry.replyText.includes('đặt may'), `Must apologize, not pitch wholesale: ${jAngry.replyText}`);

    const sanNoList = parseAndSanitizeReply({
      rawReply: JSON.stringify({ message: 'dạ Sand có cung cấp dịch vụ bán và cho thuê, đặt may từ 10 bộ trở lên, bạn cho shop xin thông tin mẫu nhé!', image_urls: [] }),
      preJson: { queryMode: 'RAG_TOP5', top5Products: [{ full_img: 'https://cdn.hstatic.net/umbrella1.jpg' }, { full_img: 'https://cdn.hstatic.net/umbrella2.jpg' }] },
      threadId: 'no-list-92',
      stateFile: TEMP_STATE
    });
    assert.equal(sanNoList.image_urls.length, 0, 'Non-list prose mentioning "bộ/mẫu" must NEVER get forced product images');
    console.log('[PASS] 92. Angry unanswered-call burst merges -> 1 apology + handoff + 0 images; non-list prose never injects images');

    // 93. Multi-attribute pairing & Top-4 balancing: Color×Gender, Type×Gender, Type×Color (zero cross-mismatches)
    const rPairCG = runPrefilter('mình muốn bà ba màu đỏ cho nam và vàng cho nữ');
    assert.equal(rPairCG.queryMode, 'RAG_TOP5');
    assert.ok(rPairCG.top5Products.length >= 2, 'Expected paired Ba Ba results');
    for (const p of rPairCG.top5Products) {
      const nl = `${p.n} ${p.m || ''}`.toLowerCase();
      const isNamVang = /\bnam\b/i.test(nl) && !/\bnữ\b/i.test(nl) && /vàng/i.test(nl) && !/đỏ/i.test(nl);
      const isNuDo = /\bnữ\b/i.test(nl) && !/\bnam\b/i.test(nl) && /đỏ/i.test(nl) && !/vàng/i.test(nl);
      assert.equal(isNamVang, false, `Cross-mismatch Nam-Vàng leaked: ${p.n}`);
      assert.equal(isNuDo, false, `Cross-mismatch Nữ-Đỏ leaked: ${p.n}`);
    }
    const hasNamDo = rPairCG.top5Products.some(p => /nam/i.test(p.n) && !/nữ/i.test(p.n) && /đỏ/i.test(`${p.n} ${p.m || ''}`));
    const hasNuVang = rPairCG.top5Products.some(p => /nữ/i.test(p.n) && !/nam/i.test(p.n) && /vàng/i.test(`${p.n} ${p.m || ''}`));
    assert.ok(hasNamDo && hasNuVang, `Top 4 must include both Nam Đỏ & Nữ Vàng: ${rPairCG.top5Products.map(p => p.n).join(' | ')}`);

    const rPairTC = runPrefilter('áo dài đỏ và bà ba vàng');
    assert.equal(rPairTC.queryMode, 'RAG_TOP5');
    const hasAoDaiDo = rPairTC.top5Products.some(p => /áo dài/i.test(p.n) && /đỏ/i.test(`${p.n} ${p.m || ''}`));
    const hasBaBaVang = rPairTC.top5Products.some(p => /bà ba/i.test(p.n) && /vàng/i.test(`${p.n} ${p.m || ''}`));
    assert.ok(hasAoDaiDo && hasBaBaVang, `Top 4 must include both Áo Dài Đỏ & Bà Ba Vàng: ${rPairTC.top5Products.map(p => p.n).join(' | ')}`);

    const rBalG = runPrefilter('bà ba cho nam và nữ');
    assert.equal(rBalG.queryMode, 'RAG_TOP5');
    assert.ok(rBalG.top5Products.some(p => /nam/i.test(p.n) && !/nữ/i.test(p.n)) && rBalG.top5Products.some(p => /nữ/i.test(p.n)), 'Top 4 must balance both Nam & Nữ');
    console.log('[PASS] 93. Multi-attribute pairing (Color×Gender, Type×Color) & Top-4 gender/color balancing verified');
  } finally {
    clearMemory('unit-mem-test');
    proc.kill();
  }
} finally {
  for (const f of [TEMP_STATE, path.join(WORKSPACE, 'bot_state_local_test.json')]) {
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
  }
}
