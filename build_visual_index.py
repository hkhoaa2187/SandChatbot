import io
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import torch
from PIL import Image
from transformers import AutoModel

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CDN_PREFIX = 'https://cdn.hstatic.net/products/200000774833/'
IMAGENET_MEAN = np.array([0.5, 0.5, 0.5], dtype=np.float32)
IMAGENET_STD = np.array([0.5, 0.5, 0.5], dtype=np.float32)


def full_img_url(raw):
    s = str(raw or '').strip()
    if not s:
        return ''
    if s.startswith('//'):
        s = 'https:' + s
    elif s.startswith('http://'):
        s = 'https://' + s[7:]
    elif not s.startswith('http://') and not s.startswith('https://'):
        s = CDN_PREFIX + s.lstrip('/')
    return s.replace(' ', '%20')


def compute_dhash_u64(pil_img):
    arr = np.asarray(pil_img.convert('L').resize((9, 8), Image.Resampling.BILINEAR), dtype=np.int16)
    diff = arr[:, 1:] > arr[:, :-1]
    h = np.uint64(0)
    for bit in diff.flatten():
        h = (h << np.uint64(1)) | np.uint64(1 if bit else 0)
    return h


def compute_spatial_hsv48(pil_img):
    rgb = np.asarray(pil_img.resize((64, 64), Image.Resampling.BILINEAR), dtype=np.uint8)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    feats = []
    for r in range(4):
        for c in range(4):
            patch = hsv[r * 16:(r + 1) * 16, c * 16:(c + 1) * 16]
            mean_hsv = patch.mean(axis=(0, 1)) / np.array([180.0, 255.0, 255.0], dtype=np.float32)
            feats.append(mean_hsv)
    vec = np.concatenate(feats).astype(np.float32)
    norm = np.linalg.norm(vec)
    if norm > 1e-8:
        vec = vec / norm
    return vec


def pil_to_tensor_chw(pil_img):
    im224 = pil_img.resize((224, 224), Image.Resampling.BILINEAR)
    arr = np.asarray(im224, dtype=np.float32) / 255.0
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return np.transpose(arr, (2, 0, 1))


def fetch_image(item):
    vec_idx, url = item
    if not url:
        return vec_idx, None
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = resp.read()
            im = Image.open(io.BytesIO(data)).convert('RGB')
            return vec_idx, im
        except Exception:
            if attempt == 0:
                time.sleep(0.15)
    return vec_idx, None


def main():
    t_start = time.time()
    rag_path = os.path.join(BASE_DIR, 'sandoutfit_rag_index.json')
    out_path = os.path.join(BASE_DIR, 'sandoutfit_visual_embeddings.npz')

    with open(rag_path, 'r', encoding='utf-8') as f:
        products = json.load(f)

    # Multi-angle jobs: up to 2 images per product (primary + secondary angle)
    jobs = []
    for p_idx, p in enumerate(products):
        seen_u = set()
        for raw_u in (p.get('imgs') or [])[:2]:
            u = full_img_url(raw_u)
            if u and u not in seen_u:
                seen_u.add(u)
                jobs.append((p_idx, u))

    total_vecs = len(jobs)
    prod_idx_arr = np.array([j[0] for j in jobs], dtype=np.int32)
    url_list = [j[1] for j in jobs]

    # Reuse existing cached vectors by URL when available to make updates blazingly fast
    cached_by_url = {}
    if os.path.exists(out_path) and '--fresh' not in sys.argv:
        try:
            old = np.load(out_path, allow_pickle=False)
            if 'urls' in old and 'emb' in old:
                old_urls = old['urls']
                old_emb = old['emb']
                old_col = old['color']
                old_dh = old['dhash']
                old_val = old['valid']
                for k, u in enumerate(old_urls):
                    if bool(old_val[k]):
                        cached_by_url[str(u)] = (old_emb[k], old_col[k], old_dh[k])
                print(f'Loaded {len(cached_by_url)} cached URL embeddings from existing index.', flush=True)
            elif 'emb' in old and os.path.exists(os.path.join(BASE_DIR, 'data_raw', 'sandoutfit_products_clean.json')):
                clean_old = json.load(open(os.path.join(BASE_DIR, 'data_raw', 'sandoutfit_products_clean.json'), 'r', encoding='utf-8'))
                raw_old_path = os.path.join(BASE_DIR, 'data_raw', 'sandoutfit_products.json')
                raw_old = json.load(open(raw_old_path, 'r', encoding='utf-8')) if os.path.exists(raw_old_path) else []
                if len(old['emb']) == len(clean_old):
                    old_emb, old_col, old_dh, old_val = old['emb'], old['color'], old['dhash'], old['valid']
                    for k, c_item in enumerate(clean_old):
                        if not bool(old_val[k]):
                            continue
                        u = full_img_url(c_item.get('i', ''))
                        if not u and k < len(raw_old):
                            anh = raw_old[k].get('anh') or []
                            if anh:
                                u = full_img_url(anh[0])
                        if u:
                            cached_by_url[u] = (old_emb[k], old_col[k], old_dh[k])
                    print(f'Migrated {len(cached_by_url)} primary URL embeddings from legacy index.', flush=True)
        except Exception as e:
            print(f'Cache skip ({e}), building fresh index.', flush=True)

    emb_mat = np.zeros((total_vecs, 1280), dtype=np.float16)
    color_mat = np.zeros((total_vecs, 48), dtype=np.float16)
    dhash_arr = np.zeros((total_vecs,), dtype=np.uint64)
    valid_arr = np.zeros((total_vecs,), dtype=bool)

    to_fetch = []
    cached_hits = 0
    for v_idx, u in enumerate(url_list):
        if u in cached_by_url:
            e, c, d = cached_by_url[u]
            emb_mat[v_idx] = e
            color_mat[v_idx] = c
            dhash_arr[v_idx] = d
            valid_arr[v_idx] = True
            cached_hits += 1
        else:
            to_fetch.append((v_idx, u))

    print(
        f'Multi-angle index: {len(products)} products -> {total_vecs} image slots '
        f'(cached={cached_hits}, to_fetch={len(to_fetch)})',
        flush=True
    )

    ok_fetched = 0
    if to_fetch:
        model = AutoModel.from_pretrained('google/mobilenet_v2_1.0_224').to('cpu').eval()
        chunk_size = 256
        with ThreadPoolExecutor(max_workers=56) as pool:
            for start in range(0, len(to_fetch), chunk_size):
                chunk = to_fetch[start:start + chunk_size]
                results = list(pool.map(fetch_image, chunk))
                tensors = []
                valid_indices = []
                for v_idx, im in results:
                    if im is None:
                        continue
                    valid_arr[v_idx] = True
                    dhash_arr[v_idx] = compute_dhash_u64(im)
                    color_mat[v_idx] = compute_spatial_hsv48(im).astype(np.float16)
                    tensors.append(pil_to_tensor_chw(im))
                    valid_indices.append(v_idx)
                    ok_fetched += 1

                if tensors:
                    with torch.inference_mode():
                        for b in range(0, len(tensors), 128):
                            batch_np = np.stack(tensors[b:b + 128], axis=0)
                            batch_t = torch.from_numpy(batch_np)
                            feats = model(pixel_values=batch_t).pooler_output
                            feats = feats / feats.norm(dim=-1, keepdim=True)
                            emb_mat[valid_indices[b:b + 128]] = feats.cpu().numpy().astype(np.float16)

                elapsed = time.time() - t_start
                print(
                    f'  Fetched {min(start + chunk_size, len(to_fetch))}/{len(to_fetch)} '
                    f'(ok={ok_fetched}, total_valid={cached_hits + ok_fetched}, {elapsed:.1f}s)',
                    flush=True
                )

    np.savez_compressed(
        out_path,
        emb=emb_mat,
        color=color_mat,
        dhash=dhash_arr,
        valid=valid_arr,
        prod_idx=prod_idx_arr,
        urls=np.array(url_list, dtype='<U260')
    )
    print(f'DONE! Total indexed vectors: {int(valid_arr.sum())}/{total_vecs} across {len(products)} products in {time.time() - t_start:.1f}s', flush=True)


if __name__ == '__main__':
    main()
