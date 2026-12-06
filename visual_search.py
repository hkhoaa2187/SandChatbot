import argparse
import base64
import io
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np
import torch
from PIL import Image
from transformers import AutoModel

IMAGENET_MEAN = np.array([0.5, 0.5, 0.5], dtype=np.float32)
IMAGENET_STD = np.array([0.5, 0.5, 0.5], dtype=np.float32)
POPCOUNT_U8 = np.array([bin(i).count('1') for i in range(256)], dtype=np.uint8)


def full_img_url(raw):
    s = str(raw or '').strip()
    if not s:
        return ''
    if s.startswith('//'):
        s = 'https:' + s
    elif s.startswith('http://'):
        s = 'https://' + s[7:]
    elif not s.startswith('http://') and not s.startswith('https://'):
        s = 'https://cdn.hstatic.net/products/200000774833/' + s.lstrip('/')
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


def detect_non_outfit_ui(pil_img):
    """Heuristic screenshot / blank UI / text document detector (zero API key needed)."""
    w, h = pil_img.size
    if w < 40 or h < 40:
        return True, 'too_small'
    im_s = pil_img.convert('RGB').resize((180, 180), Image.Resampling.BILINEAR)
    rgb = np.asarray(im_s, dtype=np.uint8)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)

    # Ultra-low saturation monochrome / white chat / document background
    low_sat_ratio = float((hsv[:, :, 1] < 24).mean())
    bright_white_ratio = float(((rgb[:, :, 0] > 235) & (rgb[:, :, 1] > 235) & (rgb[:, :, 2] > 235)).mean())
    dark_text_ratio = float((gray < 75).mean())

    # Crisp horizontal UI bars / text rows (typical in Zalo/Messenger chat screenshots)
    edges = cv2.Canny(gray, 80, 180)
    edge_density = float((edges > 0).mean())
    row_mean_std = float(np.std(gray.mean(axis=1)))

    # Typical phone chat screenshot: high bright white paper/bubble ratio + sharp text edges OR zero saturation flat UI
    is_ui = (
        (bright_white_ratio >= 0.68 and edge_density >= 0.08)
        or (low_sat_ratio >= 0.90 and bright_white_ratio >= 0.55 and dark_text_ratio >= 0.03 and edge_density >= 0.10)
        or (row_mean_std < 8.0 and edge_density < 0.02)
    )
    if is_ui:
        return True, 'ui_or_text_screenshot'
    return False, 'ok'


class VisualSearchEngine:
    def __init__(self, base_dir):
        with open(os.path.join(base_dir, 'sandoutfit_rag_index.json'), 'r', encoding='utf-8') as f:
            self.products = json.load(f)

        data = np.load(os.path.join(base_dir, 'sandoutfit_visual_embeddings.npz'), allow_pickle=False)
        self.emb_mat = data['emb'].astype(np.float32)
        self.color_mat = data['color'].astype(np.float32)
        self.dhash_arr = data['dhash'].astype(np.uint64)
        self.valid_mask = data['valid'].astype(bool)
        if 'prod_idx' in data:
            self.prod_idx = data['prod_idx'].astype(np.int32)
        else:
            self.prod_idx = np.arange(len(self.emb_mat), dtype=np.int32)

        try:
            self.model = AutoModel.from_pretrained('google/mobilenet_v2_1.0_224', local_files_only=True).to('cpu').eval()
        except Exception:
            self.model = AutoModel.from_pretrained('google/mobilenet_v2_1.0_224').to('cpu').eval()

    def _score_one_pil(self, im):
        dh_q = compute_dhash_u64(im)
        col_q = compute_spatial_hsv48(im)
        t_chw = pil_to_tensor_chw(im)

        with torch.inference_mode():
            batch_t = torch.from_numpy(t_chw[None, ...])
            feat = self.model(pixel_values=batch_t).pooler_output[0]
            feat = feat / feat.norm()
            emb_q = feat.cpu().numpy().astype(np.float32)

        sim_emb = self.emb_mat @ emb_q
        sim_col = self.color_mat @ col_q
        xor_bytes = np.bitwise_xor(self.dhash_arr, dh_q).view(np.uint8).reshape(-1, 8)
        hamming = POPCOUNT_U8[xor_bytes].sum(axis=1).astype(np.float32)
        sim_dhash = 1.0 - (hamming / 64.0)

        scores = 0.62 * sim_emb + 0.23 * sim_col + 0.15 * sim_dhash
        scores = np.where(hamming <= 6.0, scores + 0.25, scores)
        scores = np.where(self.valid_mask, scores, -999.0)
        return scores, sim_emb, sim_col, hamming

    def search_pil(self, pil_img, top_k=8):
        im = pil_img.convert('RGB')
        is_ui, ui_reason = detect_non_outfit_ui(im)

        # Evaluate Full Image + Center Person Crop (multi-crop robustness)
        w, h = im.size
        s_full, e_full, c_full, h_full = self._score_one_pil(im)
        if min(w, h) >= 120:
            crop_im = im.crop((int(w * 0.12), int(h * 0.06), int(w * 0.88), int(h * 0.94)))
            s_crop, e_crop, c_crop, h_crop = self._score_one_pil(crop_im)
            use_crop = s_crop > (s_full + 0.015)
            scores = np.where(use_crop, s_crop, s_full)
            sim_emb = np.where(use_crop, e_crop, e_full)
            sim_col = np.where(use_crop, c_crop, c_full)
            hamming = np.where(use_crop, h_crop, h_full)
        else:
            scores, sim_emb, sim_col, hamming = s_full, e_full, c_full, h_full

        # Deduplicate across multi-angle vectors belonging to the same product (keep best angle per product)
        order = np.argsort(-scores)[:max(top_k * 3, 24)]
        results = []
        seen_products = set()
        for vec_idx in order:
            vec_idx = int(vec_idx)
            if not self.valid_mask[vec_idx]:
                continue
            p_idx = int(self.prod_idx[vec_idx])
            if p_idx in seen_products or p_idx >= len(self.products):
                continue
            seen_products.add(p_idx)
            p = self.products[p_idx]
            h_dist = int(hamming[vec_idx])
            sc = float(scores[vec_idx])
            results.append({
                'index': p_idx,
                'sku': p.get('sku', ''),
                'n': p.get('n', ''),
                'c': p.get('c', ''),
                'm': p.get('m', ''),
                'g': p.get('g', ''),
                'p': p.get('p'),
                'p_max': p.get('p_max'),
                'buy': p.get('buy'),
                'u': p.get('u', ''),
                'full_url': 'https://sandoutfit.com/products/' + str(p.get('u', '')).lstrip('/'),
                'full_img': full_img_url((p.get('imgs') or [''])[0]),
                'imgs': [full_img_url(x) for x in (p.get('imgs') or []) if full_img_url(x)],
                'score': round(sc, 4),
                'sim_emb': round(float(sim_emb[vec_idx]), 4),
                'sim_col': round(float(sim_col[vec_idx]), 4),
                'hamming': h_dist
            })
            if len(results) >= top_k:
                break

        confidence = 'low'
        if results:
            top1 = results[0]
            gap = top1['score'] - (results[1]['score'] if len(results) > 1 else 0.0)
            if (
                top1['hamming'] <= 6
                or (top1['sim_emb'] >= 0.88 and top1['sim_col'] >= 0.93 and gap >= 0.03)
                or (top1['hamming'] <= 10 and top1['sim_col'] >= 0.96 and gap >= 0.035 and top1['sim_emb'] >= 0.62)
            ):
                confidence = 'high'
            elif top1['sim_emb'] >= 0.70 or (top1['score'] >= 0.76 and top1['sim_emb'] >= 0.64) or (top1['hamming'] <= 13 and top1['sim_col'] >= 0.94):
                confidence = 'medium'

        # Non-outfit UI override unless exact studio catalog match (hamming <= 6)
        likely_non_outfit = bool(is_ui and (not results or results[0]['hamming'] > 6))
        if likely_non_outfit:
            confidence = 'non_outfit'

        return {
            'confidence': confidence,
            'is_likely_non_outfit': likely_non_outfit,
            'ui_reason': ui_reason if likely_non_outfit else 'ok',
            'results': results
        }


def make_handler(engine):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

        def _send_json(self, code, obj):
            body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == '/health':
                self._send_json(200, {
                    'ok': True,
                    'count': int(engine.valid_mask.sum()),
                    'products': len(engine.products)
                })
                return
            self._send_json(404, {'error': 'not_found'})

        def do_POST(self):
            if self.path != '/search':
                self._send_json(404, {'error': 'not_found'})
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                raw = self.rfile.read(length)
                payload = json.loads(raw.decode('utf-8'))
                b64 = payload.get('imageBase64', '')
                if ',' in b64 and b64.startswith('data:'):
                    b64 = b64.split(',', 1)[1]
                img_bytes = base64.b64decode(b64)
                pil = Image.open(io.BytesIO(img_bytes))
                top_k = int(payload.get('topK', 8))
                out = engine.search_pil(pil, top_k=top_k)
                self._send_json(200, out)
            except Exception as e:
                self._send_json(500, {'error': str(e)})

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--serve', type=int, default=0)
    parser.add_argument('--image', type=str, default='')
    args = parser.parse_args()

    base_dir = os.path.dirname(os.path.abspath(__file__))
    engine = VisualSearchEngine(base_dir)

    if args.image:
        pil = Image.open(args.image)
        print(json.dumps(engine.search_pil(pil, top_k=5), ensure_ascii=False, indent=2))
        return

    port = args.serve or 3457
    srv = ThreadingHTTPServer(('0.0.0.0' if os.environ.get('VISUAL_BIND_ALL') == '1' else '127.0.0.1', port), make_handler(engine))
    print(f'Visual Search Service ready on http://127.0.0.1:{port} ({int(engine.valid_mask.sum())} vectors / {len(engine.products)} products)', flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
