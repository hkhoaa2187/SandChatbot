import argparse
import csv
import datetime
import html
import json
import os
import re
import subprocess
import sys
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RAW_DIR = os.path.join(BASE_DIR, 'data_raw')
CDN_PREFIX = 'https://cdn.hstatic.net/products/200000774833/'
UA_HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SandOutfitSync/2.0'}

MATERIAL_DICT = [
    'lụa', 'gấm', 'nhung', 'voan', 'kim sa', 'ánh kim', 'phi bóng', 'thổ cẩm',
    'taffta', 'tơ', 'kaki', 'jean', 'ren', 'da', 'lưới', 'thun', 'lông'
]

COLOR_EXTRACT_LIST = [
    'xanh dương', 'xanh lá', 'xanh ngọc', 'xanh coban', 'xanh rêu', 'xanh đen',
    'xanh than', 'xanh pastel', 'xanh biển', 'xanh két', 'xanh mint',
    'vàng đồng', 'rượu vang', 'bã trầu', 'đỏ đô', 'đỏ tươi', 'đỏ mận',
    'hồng phấn', 'hồng nhạt', 'trắng kem', 'trắng', 'đen', 'xanh', 'vàng',
    'đỏ', 'hồng', 'tím', 'cam', 'nâu', 'xám', 'bạc', 'be', 'kem', 'nude', 'loang'
]

ACC_REGEX = re.compile(
    r'(?:khăn|xích|vòng|đai|nịt|mặt nạ|ô\b|dù\b|quạt|găng tay|vớ|tất|cài tóc|nón|mấn|vấn|guốc|boot|giày|cành|cỏ|trống|giỏ|nia|súng|búa|khiên|rìu|kiếm|cung|gậy|kính|túi|bờm|cài|phụ kiện|đạo cụ)',
    re.I
)
MAIN_GARMENT_REGEX = re.compile(
    r'(?:bộ|áo|váy|set|trang phục|đầm|vest|yếm|hán phục|cổ phục|kimono|yukata|hanbok|sườn xám|nhật bình|ngũ thân|giao lĩnh|bà ba|tứ thân|jumpsuit|croptop|quần)',
    re.I
)
SKU_REGEX = re.compile(r'\b([A-Z]{2,5}\d{3,5}[A-Z]?)\b')


def nfc(s):
    return unicodedata.normalize('NFC', str(s or '').strip())


def norm_vi(s):
    s = unicodedata.normalize('NFD', nfc(s))
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')
    s = s.replace('đ', 'd').replace('Đ', 'D')
    return ' '.join(s.lower().split())


def strip_html(s):
    txt = re.sub(r'<[^>]+>', ' ', str(s or ''))
    return nfc(re.sub(r'\s+', ' ', html.unescape(txt)))


def compact_img(url):
    u = str(url or '').strip()
    if not u:
        return ''
    if u.startswith('//'):
        u = 'https:' + u
    elif u.startswith('http://'):
        u = 'https://' + u[7:]
    if u.startswith(CDN_PREFIX):
        return u[len(CDN_PREFIX):]
    return u


def resolve_data_file(filename):
    p_raw = os.path.join(RAW_DIR, filename)
    if os.path.exists(p_raw):
        return p_raw
    p_root = os.path.join(BASE_DIR, filename)
    if os.path.exists(p_root):
        return p_root
    return None


def fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers=UA_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def fetch_all_collections():
    out = []
    seen = set()
    page = 1
    while page <= 30:
        url = f'https://sandoutfit.com/collections.json?limit=50&page={page}'
        data = fetch_json(url).get('collections') or []
        if not data:
            break
        added = 0
        for c in data:
            h = c.get('handle', '')
            if h and h not in seen:
                seen.add(h)
                out.append(c)
                added += 1
        if len(data) < 50 or added == 0:
            break
        page += 1
    return out


def fetch_products_page(page):
    url = f'https://sandoutfit.com/collections/all/products.json?limit=50&page={page}'
    return page, fetch_json(url, timeout=20).get('products') or []


def fetch_all_products():
    # Binary/sequential probe step to find approximate last page quickly
    p1 = fetch_products_page(1)[1]
    if not p1:
        return []
    all_pages = {1: p1}
    batch_start = 2
    batch_size = 12
    while batch_start <= 250:
        pages_to_fetch = list(range(batch_start, batch_start + batch_size))
        reached_end = False
        with ThreadPoolExecutor(max_workers=8) as ex:
            futs = [ex.submit(fetch_products_page, pg) for pg in pages_to_fetch]
            for fut in as_completed(futs):
                pg, items = fut.result()
                if items:
                    all_pages[pg] = items
                else:
                    reached_end = True
        if reached_end:
            break
        batch_start += batch_size

    out = []
    seen_ids = set()
    for pg in sorted(all_pages.keys()):
        for item in all_pages[pg]:
            pid = str(item.get('id', ''))
            if pid and pid not in seen_ids:
                seen_ids.add(pid)
                out.append(item)
    return out


def to_k(price_raw):
    try:
        val = int(float(str(price_raw).replace(',', '').strip()))
        if val <= 0:
            return None
        return val // 1000 if val >= 1000 else val
    except Exception:
        return None


def parse_parts_from_variants(variants, category_str):
    rent_parts = []
    buy_prices = []
    variant_skus = []
    is_acc_cat = any(k in norm_vi(category_str) for k in ['dao cu', 'phu kien'])

    for v in variants or []:
        v_title = nfc(v.get('title', ''))
        v_sku = nfc(v.get('sku', '')).upper()
        pk = to_k(v.get('price'))
        if v_sku and re.match(r'^[A-Z]{2,5}\d{3,5}[A-Z]?$', v_sku):
            variant_skus.append(v_sku)

        norm_vt = norm_vi(v_title)
        if pk is None:
            continue

        # Identify Buy vs Rent variants
        if norm_vt == 'mua' or norm_vt.startswith('mua /') or norm_vt.startswith('mua '):
            buy_prices.append(pk)
            continue

        part_name = v_title
        if '/' in v_title:
            segs = [s.strip() for s in v_title.split('/') if s.strip()]
            if segs and norm_vi(segs[0]) in ('thue', 'cho thue', 'default title'):
                part_name = ' / '.join(segs[1:]) if len(segs) > 1 else ''
        elif norm_vt in ('thue', 'cho thue', 'default title'):
            part_name = ''

        part_sku_m = SKU_REGEX.search(part_name)
        part_sku = part_sku_m.group(1) if part_sku_m else v_sku
        is_acc = (not is_acc_cat) and bool(ACC_REGEX.search(part_name)) and not bool(MAIN_GARMENT_REGEX.search(re.sub(ACC_REGEX, '', part_name)))
        rent_parts.append({
            'n': part_name,
            'sku': part_sku,
            'p': pk,
            'acc': is_acc
        })

    return rent_parts, buy_prices, list(dict.fromkeys(variant_skus))


def parse_parts_from_legacy_g(g_str, category_str):
    parts_raw = [p.strip() for p in str(g_str or '').split('|') if p.strip()]
    is_acc_cat = any(k in norm_vi(category_str) for k in ['dao cu', 'phu kien'])
    out = []
    for pr in parts_raw:
        m = re.match(r'^(.*?):\s*(\d+)\s*k\b', pr, re.I)
        if m:
            pname = nfc(m.group(1))
            pk = int(m.group(2))
        else:
            m_num = re.search(r'(\d+)\s*k\b', pr, re.I)
            if not m_num:
                continue
            pname = nfc(re.sub(r'\d+\s*k\b', '', pr, flags=re.I))
            pk = int(m_num.group(1))
        if pk <= 0:
            continue
        msku = SKU_REGEX.search(pname)
        is_acc = (not is_acc_cat) and bool(ACC_REGEX.search(pname)) and not bool(MAIN_GARMENT_REGEX.search(re.sub(ACC_REGEX, '', pname)))
        out.append({
            'n': pname,
            'sku': msku.group(1) if msku else '',
            'p': pk,
            'acc': is_acc
        })
    return out


def compute_main_and_max_price(parts, fallback_g, cat):
    if not parts:
        nums = [int(x) for x in re.findall(r'(\d+)\s*k\b', str(fallback_g or ''), re.I) if int(x) > 0]
        if not nums:
            return None, None
        return min(nums), (sum(nums) if len(nums) > 1 else min(nums))

    main_prices = [x['p'] for x in parts if not x.get('acc') and x.get('p')]
    all_prices = [x['p'] for x in parts if x.get('p')]
    if not all_prices:
        return None, None
    p_main = min(main_prices) if main_prices else min(all_prices)
    p_max = sum(all_prices) if len(all_prices) > 1 else all_prices[0]
    return p_main, p_max


def extract_colors(name, tags_str, fallback_color):
    found = []
    if fallback_color:
        for c in str(fallback_color).split(','):
            c_clean = nfc(c).lower()
            if c_clean and c_clean not in found:
                found.append(c_clean)
    if found:
        return ','.join(found)

    hay = norm_vi(f'{name} {tags_str}')
    for col in COLOR_EXTRACT_LIST:
        cn = norm_vi(col)
        if cn in ('be', 'kem', 'bac', 'do'):
            # Strict suffix/color check to avoid "Màu Be" vs "bé" or "đồ"
            raw_l = f' {nfc(name).lower()} {nfc(tags_str).lower()} '
            if col == 'be' and re.search(r'(?:màu be|\bbe\b)', raw_l) and not re.search(r'\bbé\b', raw_l):
                found.append('be')
            elif col == 'kem' and re.search(r'(?:trắng kem|màu kem|\bkem\b)', raw_l):
                found.append('kem')
            elif col == 'bạc' and re.search(r'(?:ánh bạc|màu bạc|\bbạc\b)', raw_l):
                found.append('bạc')
            elif col == 'đỏ' and re.search(r'(?:\bđỏ\b|\bđỏ đô\b|\bđỏ tươi\b)', raw_l):
                found.append('đỏ')
        else:
            if re.search(r'(?:^|\s)' + re.escape(cn) + r'(?:$|\s|[,.;:!?/()-])', hay):
                if not any(col in prev for prev in found):
                    found.append(col)
    return ','.join(found[:3])


def extract_materials(hay_norm):
    mats = []
    for mat in MATERIAL_DICT:
        mn = norm_vi(mat)
        if re.search(r'(?:^|\s)' + re.escape(mn) + r'(?:$|\s|[,.;:!?/()-])', hay_norm):
            mats.append(mat)
    return mats


def extract_genders(name, cat, tags_str, body_txt=''):
    hay_nfc_lower = f'{name} {cat} {tags_str}'.lower()
    hay_norm = norm_vi(f'{name} {cat} {tags_str}')
    gens = []
    if re.search(r'\b(?:tre em|cap 1|mam non|thieu nhi|cho be)\b', hay_norm) or re.search(r'(?:^|[\s,.;:!?/()-])bé(?:$|[\s,.;:!?/()-])', hay_nfc_lower):
        gens.append('trẻ em')
    if re.search(r'\bnam\b', hay_norm):
        gens.append('nam')
    if re.search(r'\b(?:nu|vay|dam|yem|co dau|suon xam|nhat binh)\b', hay_norm):
        gens.append('nữ')
    return gens


def build_collections_map(live_cols):
    existing_path = os.path.join(BASE_DIR, 'collections_map.json')
    existing_by_handle = {}
    if os.path.exists(existing_path):
        try:
            for c in json.load(open(existing_path, 'r', encoding='utf-8')):
                existing_by_handle[c['handle']] = c
        except Exception:
            pass

    if not live_cols:
        return list(existing_by_handle.values())

    merged = []
    seen = set()
    for lc in live_cols:
        handle = nfc(lc.get('handle', ''))
        if not handle or handle == 'all' or handle in seen:
            continue
        seen.add(handle)
        prev = existing_by_handle.get(handle, {})
        title = nfc(prev.get('title') or lc.get('title') or handle)
        kws = prev.get('keywords') or []
        if not kws:
            base_kw = title.lower()
            clean_kw = re.sub(r'^(?:cho thuê|bán & cho thuê|bán và cho thuê|thuê)\s+', '', base_kw).strip()
            kws = list(dict.fromkeys([x for x in [clean_kw, base_kw] if x and len(x) >= 2]))
        merged.append({
            'handle': handle,
            'title': title,
            'url': f'https://sandoutfit.com/collections/{handle}',
            'count': int(lc.get('products_count') or prev.get('count') or 0),
            'priority': int(prev.get('priority') or 60),
            'keywords': kws
        })

    # Keep any curated overrides not in live feed just in case
    for h, prev in existing_by_handle.items():
        if h not in seen:
            merged.append(prev)

    merged.sort(key=lambda x: (-x.get('priority', 50), -x.get('count', 0)))
    return merged


def write_compact_json_list(path, items):
    with open(path, 'w', encoding='utf-8') as f:
        f.write('[\n')
        total = len(items)
        for i, item in enumerate(items):
            line = json.dumps(item, ensure_ascii=False, separators=(',', ':'))
            f.write('  ' + line + (',\n' if i < total - 1 else '\n'))
        f.write(']\n')


def main():
    parser = argparse.ArgumentParser(description='Sync 100% live catalog from sandoutfit.com and build clean RAG index.')
    parser.add_argument('--offline', action='store_true', help='Rebuild from data_raw/ without calling sandoutfit.com')
    parser.add_argument('--with-vision', action='store_true', help='Also rebuild Visual Search embeddings after catalog sync')
    args = parser.parse_args()

    # Load legacy raw sources for merge fallback & curated fields
    legacy_clean_by_slug = {}
    legacy_clean_by_id = {}
    legacy_raw_by_id = {}
    csv_imgs = {}

    clean_path = resolve_data_file('sandoutfit_products_clean.json')
    raw_path = resolve_data_file('sandoutfit_products.json')
    csv_path = resolve_data_file('sandoutfit_products.csv')

    clean_list = json.load(open(clean_path, 'r', encoding='utf-8')) if clean_path else []
    raw_list = json.load(open(raw_path, 'r', encoding='utf-8')) if raw_path else []

    for c_item, r_item in zip(clean_list, raw_list):
        pid = nfc(r_item.get('ma', ''))
        slug = nfc(c_item.get('u', ''))
        if slug:
            legacy_clean_by_slug[slug] = (c_item, r_item)
        if pid:
            legacy_clean_by_id[pid] = (c_item, r_item)
            legacy_raw_by_id[pid] = r_item

    if csv_path:
        with open(csv_path, 'r', encoding='utf-8-sig') as f:
            for row in csv.DictReader(f):
                sku = nfc(row.get('Ma_Phien_Ban', '')).upper()
                if not sku:
                    continue
                links = [compact_img(row.get(k, '')) for k in ('Link_Hinh_1', 'Link_Hinh_2', 'Link_Hinh_3')]
                csv_imgs[sku] = [x for x in links if x]

    live_cols = []
    live_products = []
    if not args.offline:
        print('Fetching collections from https://sandoutfit.com/collections.json ...')
        try:
            live_cols = fetch_all_collections()
            print(f'Fetched {len(live_cols)} collections.')
        except Exception as e:
            print(f'Warning: failed fetching collections ({e}), keeping existing collections_map.json.')

        print('Fetching all products from https://sandoutfit.com/collections/all/products.json ...')
        try:
            live_products = fetch_all_products()
            print(f'Fetched {len(live_products)} live products from sandoutfit.com!')
        except Exception as e:
            print(f'Warning: failed fetching live products ({e}), falling back to data_raw/.')

    cols_map = build_collections_map(live_cols)
    write_compact_json_list(os.path.join(BASE_DIR, 'collections_map.json'), cols_map)

    rag_index = []
    if live_products:
        for lp in live_products:
            pid = nfc(lp.get('id', ''))
            slug = nfc(lp.get('handle', ''))
            name = nfc(lp.get('title', ''))
            cat = nfc(lp.get('product_type', ''))
            body_txt = strip_html(lp.get('body_html', ''))

            leg_pair = legacy_clean_by_id.get(pid) or legacy_clean_by_slug.get(slug)
            c_leg, r_leg = leg_pair if leg_pair else ({}, {})

            raw_tags_src = lp.get('tags')
            if isinstance(raw_tags_src, list):
                raw_tags = [nfc(t) for t in raw_tags_src]
            else:
                raw_tags = [nfc(t) for t in str(raw_tags_src or r_leg.get('tags') or '').split(',')]
            tags_clean = [t for t in raw_tags if t and not t.startswith('ton_')]
            tags_str = ', '.join(dict.fromkeys(tags_clean))

            # Extract variants & prices
            rent_parts, buy_prices, var_skus = parse_parts_from_variants(lp.get('variants'), cat)
            legacy_g = nfc(c_leg.get('g', ''))
            if len(rent_parts) <= 1 and '|' in legacy_g:
                leg_parts = parse_parts_from_legacy_g(legacy_g, cat)
                if len(leg_parts) > len(rent_parts):
                    rent_parts = leg_parts

            # Compact formatted g string
            if len(rent_parts) > 1:
                g_str = '|'.join(f"{x['n']}:{x['p']}k" if x['n'] else f"{x['p']}k" for x in rent_parts)
            elif len(rent_parts) == 1:
                g_str = f"{rent_parts[0]['p']}k" if not rent_parts[0]['n'] else f"{rent_parts[0]['n']}:{rent_parts[0]['p']}k"
            else:
                g_str = legacy_g

            p_main, p_max = compute_main_and_max_price(rent_parts, g_str, cat)

            # SKUs extraction (main title -> variants -> rent_parts names -> legacy)
            all_skus = []
            m_title_sku = SKU_REGEX.search(name)
            if m_title_sku:
                all_skus.append(m_title_sku.group(1))
            for vs in var_skus:
                if vs not in all_skus:
                    all_skus.append(vs)
            for rp in rent_parts:
                if rp.get('sku') and rp['sku'] not in all_skus:
                    all_skus.append(rp['sku'])
            for m in SKU_REGEX.findall(f'{name} {g_str}'):
                if m not in all_skus:
                    all_skus.append(m)
            primary_sku = all_skus[0] if all_skus else ''

            color = extract_colors(name, tags_str, c_leg.get('m', ''))
            mats = extract_materials(norm_vi(f'{name} {tags_str} {body_txt}'))
            gens = extract_genders(name, cat, tags_str, body_txt)

            # Images: live images first, then legacy, then CSV by primary SKU
            imgs = []
            seen_img = set()
            live_imgs = [compact_img((im or {}).get('src', '')) for im in (lp.get('images') or [])]
            leg_imgs = [compact_img(c_leg.get('i', ''))] + [compact_img(x) for x in (r_leg.get('anh') or [])]
            for im in live_imgs + leg_imgs + csv_imgs.get(primary_sku, []):
                if im and im not in seen_img:
                    seen_img.add(im)
                    imgs.append(im)
                if len(imgs) >= 4:
                    break

            entry = {
                'id': pid,
                'sku': primary_sku,
                'n': name,
                'c': cat,
                'm': color,
                'g': g_str,
                'p': p_main,
                't': tags_str,
                'mat': mats,
                'gen': gens,
                'u': slug,
                'imgs': imgs
            }
            if len(all_skus) > 1:
                entry['skus'] = all_skus
            if len(rent_parts) > 1 and p_max and p_max != p_main:
                entry['p_max'] = p_max
            if buy_prices:
                entry['buy'] = min(buy_prices)
            if lp.get('available') is False:
                entry['avail'] = False
            rag_index.append(entry)
    else:
        # Offline fallback rebuild from data_raw/
        for idx, (c_leg, r_leg) in enumerate(zip(clean_list, raw_list), start=1):
            pid = nfc(r_leg.get('ma') or str(idx))
            name = nfc(c_leg.get('n', ''))
            cat = nfc(c_leg.get('c', ''))
            slug = nfc(c_leg.get('u', ''))
            legacy_g = nfc(c_leg.get('g', ''))
            rent_parts = parse_parts_from_legacy_g(legacy_g, cat)
            p_main, p_max = compute_main_and_max_price(rent_parts, legacy_g, cat)
            raw_tags = [nfc(t) for t in str(r_leg.get('tags') or '').split(',') if nfc(t) and not nfc(t).startswith('ton_')]
            tags_str = ', '.join(dict.fromkeys(raw_tags))

            all_skus = list(dict.fromkeys(SKU_REGEX.findall(f'{name} {legacy_g}')))
            primary_sku = all_skus[0] if all_skus else ''
            color = extract_colors(name, tags_str, c_leg.get('m', ''))
            mats = extract_materials(norm_vi(f'{name} {tags_str}'))
            gens = extract_genders(name, cat, tags_str)

            imgs = []
            seen_img = set()
            for im in [compact_img(c_leg.get('i', ''))] + [compact_img(x) for x in (r_leg.get('anh') or [])] + csv_imgs.get(primary_sku, []):
                if im and im not in seen_img:
                    seen_img.add(im)
                    imgs.append(im)
                if len(imgs) >= 4:
                    break

            entry = {
                'id': pid,
                'sku': primary_sku,
                'n': name,
                'c': cat,
                'm': color,
                'g': legacy_g,
                'p': p_main,
                't': tags_str,
                'mat': mats,
                'gen': gens,
                'u': slug,
                'imgs': imgs
            }
            if len(all_skus) > 1:
                entry['skus'] = all_skus
            if len(rent_parts) > 1 and p_max and p_max != p_main:
                entry['p_max'] = p_max
            rag_index.append(entry)

    rag_path = os.path.join(BASE_DIR, 'sandoutfit_rag_index.json')
    write_compact_json_list(rag_path, rag_index)

    # Update rag_attributes_taxonomy.json metadata
    tax_path = os.path.join(BASE_DIR, 'rag_attributes_taxonomy.json')
    if os.path.exists(tax_path):
        tax = json.load(open(tax_path, 'r', encoding='utf-8'))
        tax['meta'] = {
            'source': 'https://sandoutfit.com/ (Haravan live sync) + data_raw/',
            'total_products': len(rag_index),
            'total_collections': len(cols_map),
            'updated_at': datetime.date.today().isoformat()
        }
        with open(tax_path, 'w', encoding='utf-8') as f:
            json.dump(tax, f, ensure_ascii=False, indent=2)

    # Print diagnostics
    no_sku = sum(1 for x in rag_index if not x.get('sku'))
    no_price = sum(1 for x in rag_index if not x.get('p'))
    no_gen = sum(1 for x in rag_index if not x.get('gen'))
    no_mat = sum(1 for x in rag_index if not x.get('mat'))
    with_parts = sum(1 for x in rag_index if x.get('parts'))
    print(f'Wrote sandoutfit_rag_index.json ({len(rag_index)} products, {round(os.path.getsize(rag_path)/1024/1024, 2)} MB)')
    print(f'Stats: no_sku={no_sku}, no_price={no_price}, no_gen={no_gen}, no_mat={no_mat}, with_parts={with_parts}')

    if args.with_vision:
        vis_builder = os.path.join(BASE_DIR, 'build_visual_index.py')
        if os.path.exists(vis_builder):
            subprocess.check_call([sys.executable, vis_builder])
        else:
            print('Note: build_visual_index.py not found in project root.')


if __name__ == '__main__':
    main()
