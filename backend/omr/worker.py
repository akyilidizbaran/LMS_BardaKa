#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
OMR Worker v22 - Bounded CLAHE + Gray-Consensus
Usage: python worker.py <input_file> <template_json> <output_dir>

v22 Changes:
- Bounded CLAHE: 0.75*gray + 0.25*clahe (only if gray >= mark_th - 0.015)
- Gray-consensus: reject rescue if best_choice_gray != best_choice_clahe
- Noise veto for rescue: noise_gap >= max(0.02, 0.45*margin)
- Debug: best_gray, best_clahe, choice_gray, choice_clahe, clahe_enabled
"""

import sys
import os
import json
import time
import traceback
from pathlib import Path

if sys.platform == 'win32':
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

try:
    import cv2
    import numpy as np
except ImportError:
    print(json.dumps({"error": "OpenCV not installed"}), file=sys.stderr)
    sys.exit(1)

try:
    import fitz
except ImportError:
    fitz = None

DEBUG = os.environ.get('OMR_DEBUG', '0') == '1'
STRICT = os.environ.get('OMR_STRICT', '1') != '0'

DEFAULT_PAGE_W = 1700
DEFAULT_PAGE_H = 2200

HOUGH_DP = 1.2
HOUGH_MIN_DIST = 16
HOUGH_PARAM1 = 120
HOUGH_PARAM2 = 25
HOUGH_MIN_RADIUS = 7
HOUGH_MAX_RADIUS = 14
DOWNSCALE_WIDTH = 1200

ROWS_PER_BLOCK = 52
CHOICES_PER_ROW = 5
EXPECTED_QUESTION_COUNT = 156

ANSWER_X_RATIO_PRIMARY = 0.52
ANSWER_X_RATIO_FALLBACK = 0.45

# Thresholding constants
MARK_TH_FLOOR = 0.09
MARGIN_TH_FLOOR = 0.03
Z_TH_OK = 1.8
Z_TH_FAINT = 2.5
MIN_STRONG_MARKS_FOR_FAINT = 3
MIN_STRONG_FOR_EMPTY_BLOCK = 2

# Top-rows rescue constants
TOP_ROWS_COUNT = 12
DY_CANDIDATES = [-18, -12, -8, -4, 0, 4, 8, 12, 18]
TOP_ROWS_MIN_SUM = 0.3

# Rescue grid search
RESCUE_DX = [-6, -4, -2, 0, 2, 4, 6]
RESCUE_DY = [-6, -4, -2, 0, 2, 4, 6]
RESCUE_R_SCALES = [0.92, 1.00, 1.08]


def load_image(input_path):
    ext = Path(input_path).suffix.lower()
    if ext == '.pdf':
        if fitz is None:
            raise RuntimeError("PyMuPDF not installed")
        doc = fitz.open(input_path)
        pix = doc.load_page(0).get_pixmap(dpi=200)
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
        if pix.n == 4:
            img = cv2.cvtColor(img, cv2.COLOR_RGBA2BGR)
        elif pix.n == 3:
            img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        doc.close()
        return img
    img = cv2.imread(input_path)
    if img is None:
        raise RuntimeError(f"Cannot read: {input_path}")
    return img


def order_points(pts):
    pts = np.array(pts, dtype=np.float32)
    rect = np.zeros((4, 2), dtype=np.float32)
    s = pts.sum(axis=1)
    rect[0], rect[2] = pts[np.argmin(s)], pts[np.argmax(s)]
    d = np.diff(pts, axis=1)
    rect[1], rect[3] = pts[np.argmin(d)], pts[np.argmax(d)]
    return rect


def rough_page_warp(img, target_w, target_h, debug_dir=None):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.dilate(cv2.Canny(blurred, 50, 150), cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    
    if not contours:
        return img, False
    
    page_corners = None
    for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:5]:
        approx = cv2.approxPolyDP(cnt, 0.02 * cv2.arcLength(cnt, True), True)
        if len(approx) == 4:
            page_corners = approx.reshape(4, 2)
            break
    
    if page_corners is None:
        h, w = gray.shape[:2]
        page_corners = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
    
    M = cv2.getPerspectiveTransform(order_points(page_corners), 
                                     np.array([[0, 0], [target_w, 0], [target_w, target_h], [0, target_h]], dtype=np.float32))
    warped = cv2.warpPerspective(img, M, (target_w, target_h))
    if debug_dir:
        cv2.imwrite(os.path.join(debug_dir, '02_warped.png'), warped)
    return warped, True


def find_corner_marker(gray_roi, corner, min_area=500):
    _, thresh = cv2.threshold(gray_roi, 80, 255, cv2.THRESH_BINARY_INV)
    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    h, w = gray_roi.shape
    candidates = []
    
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < min_area:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        if not (0.7 < bw/bh < 1.4):
            continue
        hull = cv2.convexHull(cnt)
        if cv2.contourArea(hull) > 0 and area / cv2.contourArea(hull) < 0.75:
            continue
        M = cv2.moments(cnt)
        if M['m00'] == 0:
            continue
        cx, cy = M['m10'] / M['m00'], M['m01'] / M['m00']
        
        scores = {'tl': (w-cx)+(h-cy), 'tr': cx+(h-cy), 'br': cx+cy, 'bl': (w-cx)+cy}
        candidates.append((cx, cy, scores.get(corner, area)))
    
    if not candidates:
        return None
    return sorted(candidates, key=lambda x: x[2], reverse=True)[0][:2]


def fine_warp_with_corners(warped_rough, target_w, target_h, debug_dir=None):
    gray = cv2.cvtColor(warped_rough, cv2.COLOR_BGR2GRAY) if len(warped_rough.shape) == 3 else warped_rough
    h, w = gray.shape
    roi_w, roi_h = int(w * 0.15), int(h * 0.12)
    
    found = []
    for rx, ry, corner in [(0, 0, 'tl'), (w-roi_w, 0, 'tr'), (w-roi_w, h-roi_h, 'br'), (0, h-roi_h, 'bl')]:
        res = find_corner_marker(gray[ry:ry+roi_h, rx:rx+roi_w], corner)
        found.append((rx + res[0], ry + res[1]) if res else None)
    
    if None in found:
        return warped_rough, False, "corners missing"
    
    src = np.array(found, dtype=np.float32)
    mx, my = int(target_w * 0.03), int(target_h * 0.03)
    dst = np.array([[mx, my], [target_w-mx, my], [target_w-mx, target_h-my], [mx, target_h-my]], dtype=np.float32)
    warped = cv2.warpPerspective(warped_rough, cv2.getPerspectiveTransform(src, dst), (target_w, target_h))
    if debug_dir:
        cv2.imwrite(os.path.join(debug_dir, '04_final.png'), warped)
    return warped, True, None


def detect_circles(gray, debug_dir=None):
    h, w = gray.shape
    scale = DOWNSCALE_WIDTH / w
    small = cv2.resize(gray, (DOWNSCALE_WIDTH, int(h * scale)), interpolation=cv2.INTER_AREA)
    circles = cv2.HoughCircles(cv2.GaussianBlur(small, (5, 5), 0), cv2.HOUGH_GRADIENT, dp=HOUGH_DP,
                               minDist=max(int(HOUGH_MIN_DIST * scale), 8), param1=HOUGH_PARAM1, param2=HOUGH_PARAM2,
                               minRadius=max(int(HOUGH_MIN_RADIUS * scale), 4), maxRadius=max(int(HOUGH_MAX_RADIUS * scale), 10))
    if circles is None:
        return []
    return [(cx / scale, cy / scale, r / scale) for cx, cy, r in circles[0]]


def isolate_answer_circles(circles, page_w, page_h):
    if not circles:
        return []
    answer = [(x, y, r) for x, y, r in circles if x > page_w * ANSWER_X_RATIO_PRIMARY]
    if len(answer) < 50:
        answer = [(x, y, r) for x, y, r in circles if x > page_w * ANSWER_X_RATIO_FALLBACK]
    return answer


def cluster_1d(values, tolerance):
    if not values:
        return []
    sorted_vals = np.sort(values)
    clusters = [[sorted_vals[0]]]
    for v in sorted_vals[1:]:
        if v - clusters[-1][-1] < tolerance:
            clusters[-1].append(v)
        else:
            clusters.append([v])
    return [np.mean(c) for c in clusters]


def split_into_blocks(circles, page_w):
    if not circles:
        return []
    
    x_vals = [c[0] for c in circles]
    sorted_x = np.sort(x_vals)
    n = len(sorted_x)
    if n < 30:
        return []
    
    x_centers = [np.median(sorted_x[:n//3]), np.median(sorted_x[n//3:2*n//3]), np.median(sorted_x[2*n//3:])]
    
    blocks = [[] for _ in range(3)]
    for c in circles:
        blocks[np.argmin([abs(c[0] - xc) for xc in x_centers])].append(c)
    
    result = []
    for i, bc in enumerate(blocks):
        if len(bc) < 10:
            continue
        xs, ys = [c[0] for c in bc], [c[1] for c in bc]
        result.append({
            'name': f'block{i+1}', 
            'q_start': 1 + i * ROWS_PER_BLOCK, 
            'q_end': (i + 1) * ROWS_PER_BLOCK,
            'circles': bc, 
            'x_min': min(xs), 'x_max': max(xs), 
            'y_min': min(ys), 'y_max': max(ys)
        })
    
    result.sort(key=lambda b: np.mean([c[0] for c in b['circles']]))
    for i, b in enumerate(result):
        b['name'], b['q_start'], b['q_end'] = f'block{i+1}', 1 + i * ROWS_PER_BLOCK, (i + 1) * ROWS_PER_BLOCK
    
    return result


def build_grid_fixed_rows(block, expected_rows=ROWS_PER_BLOCK, default_r=10):
    circles = block.get('circles', [])
    if not circles:
        return None
    
    radii = [c[2] for c in circles]
    median_radius = np.median(radii) if radii else default_r
    
    x_vals = [c[0] for c in circles]
    x_tolerance = median_radius * 1.5
    x_clusters = cluster_1d(x_vals, x_tolerance)
    
    cluster_support = []
    for xc in x_clusters:
        count = sum(1 for c in circles if abs(c[0] - xc) < x_tolerance)
        cluster_support.append((xc, count))
    
    cluster_support.sort(key=lambda x: x[1], reverse=True)
    x_centers = sorted([cs[0] for cs in cluster_support[:CHOICES_PER_ROW]])
    
    if len(x_centers) < CHOICES_PER_ROW:
        spacing = np.median(np.diff(x_centers)) if len(x_centers) >= 2 else 30
        while len(x_centers) < CHOICES_PER_ROW:
            x_centers.append(x_centers[-1] + spacing if x_centers else block['x_min'])
        x_centers = sorted(x_centers)[:CHOICES_PER_ROW]
    
    y_vals = [c[1] for c in circles]
    y_tolerance = median_radius * 1.2
    y_clusters = cluster_1d(y_vals, y_tolerance)
    
    if len(y_clusters) >= 2:
        y_top = min(y_clusters)
        y_bottom = max(y_clusters)
        
        if len(y_clusters) > 5:
            diffs = np.diff(sorted(y_clusters))
            estimated_step = np.median(diffs)
        else:
            estimated_step = (y_bottom - y_top) / (expected_rows - 1)
        
        expansion = np.clip(2 * estimated_step, 30, 90)
        y_top = max(0, y_top - expansion)
        
        step = (y_bottom - y_top) / (expected_rows - 1) if expected_rows > 1 else 0
        y_centers = [y_top + i * step for i in range(expected_rows)]
    else:
        y_top, y_bottom = block['y_min'], block['y_max']
        step = (y_bottom - y_top) / (expected_rows - 1) if expected_rows > 1 else 0
        y_centers = [y_top + i * step for i in range(expected_rows)]
    
    return {'x_centers': x_centers, 'y_centers': y_centers, 'radius': median_radius}


def score_bubble(gray, x, y, r):
    """Annulus scoring for bubble detection."""
    h, w = gray.shape
    r1, r2 = int(0.35 * r), int(0.85 * r)
    rb1, rb2 = int(1.05 * r), int(1.35 * r)
    
    margin = rb2 + 2
    x1, x2 = max(0, int(x - margin)), min(w, int(x + margin))
    y1, y2 = max(0, int(y - margin)), min(h, int(y + margin))
    if x2 <= x1 or y2 <= y1:
        return 0.0
    
    yy, xx = np.ogrid[y1:y2, x1:x2]
    dist_sq = (xx - x) ** 2 + (yy - y) ** 2
    
    fill_mask = (dist_sq >= r1**2) & (dist_sq <= r2**2)
    bg_mask = (dist_sq >= rb1**2) & (dist_sq <= rb2**2)
    
    roi = gray[y1:y2, x1:x2]
    fill_px, bg_px = roi[fill_mask], roi[bg_mask]
    
    if len(fill_px) == 0 or len(bg_px) == 0:
        return 0.0
    
    return max(0.0, (np.mean(bg_px) - np.mean(fill_px)) / 255.0)


def score_bubble_rescue(gray, gray_clahe, x, y, r, mark_th=0.09):
    """v22: Bounded CLAHE blend - only blend if gray has supporting signal."""
    score_gray = score_bubble(gray, x, y, r)
    score_clahe = score_bubble(gray_clahe, x, y, r) if gray_clahe is not None else 0
    
    # v22: Only enable CLAHE blend if gray score is close to mark threshold
    clahe_enabled = (score_gray >= mark_th - 0.015)
    if clahe_enabled:
        return 0.75 * score_gray + 0.25 * score_clahe, True
    else:
        return score_gray, False


def compute_ink_ratio(gray, x, y, r):
    """Compute ink ratio in fill annulus (0.28r -> 0.75r)."""
    h, w = gray.shape
    r1, r2 = int(0.28 * r), int(0.75 * r)
    rb1, rb2 = int(1.05 * r), int(1.35 * r)
    
    margin = rb2 + 2
    x1, x2 = max(0, int(x - margin)), min(w, int(x + margin))
    y1, y2 = max(0, int(y - margin)), min(h, int(y + margin))
    if x2 <= x1 or y2 <= y1:
        return 0.0
    
    yy, xx = np.ogrid[y1:y2, x1:x2]
    dist_sq = (xx - x) ** 2 + (yy - y) ** 2
    
    fill_mask = (dist_sq >= r1**2) & (dist_sq <= r2**2)
    bg_mask = (dist_sq >= rb1**2) & (dist_sq <= rb2**2)
    
    roi = gray[y1:y2, x1:x2]
    bg_px = roi[bg_mask]
    
    if len(bg_px) < 10:
        return 0.0
    
    bg_mean = np.mean(bg_px)
    bg_std = np.std(bg_px) + 1e-6
    ink_th = bg_mean - 1.0 * bg_std
    
    fill_px = roi[fill_mask]
    if len(fill_px) == 0:
        return 0.0
    
    ink_count = np.sum(fill_px < ink_th)
    return ink_count / len(fill_px)


def compute_noise_at_midpoint(gray, x, y, r):
    """Compute noise score at midpoint using small mask + ring."""
    h, w = gray.shape
    
    r_inner = int(0.22 * r)
    r_ring1, r_ring2 = int(0.95 * r), int(1.20 * r)
    
    margin = r_ring2 + 2
    x1, x2 = max(0, int(x - margin)), min(w, int(x + margin))
    y1, y2 = max(0, int(y - margin)), min(h, int(y + margin))
    if x2 <= x1 or y2 <= y1:
        return 0.0
    
    yy, xx = np.ogrid[y1:y2, x1:x2]
    dist_sq = (xx - x) ** 2 + (yy - y) ** 2
    
    inner_mask = dist_sq <= r_inner**2
    ring_mask = (dist_sq >= r_ring1**2) & (dist_sq <= r_ring2**2)
    
    roi = gray[y1:y2, x1:x2]
    
    bg_mask = dist_sq >= r_ring2**2
    bg_px = roi[bg_mask]
    if len(bg_px) < 10:
        bg_mean = 200
    else:
        bg_mean = np.mean(bg_px)
    
    inner_px = roi[inner_mask]
    inner_score = max(0, (bg_mean - np.mean(inner_px)) / 255.0) if len(inner_px) > 0 else 0
    
    ring_px = roi[ring_mask]
    ring_score = max(0, (bg_mean - np.mean(ring_px)) / 255.0) if len(ring_px) > 0 else 0
    
    return max(inner_score, ring_score)


def compute_noise_max(gray, coords, radius):
    """Compute max noise at midpoints between bubble centers."""
    if len(coords) < 2:
        return 0.0
    
    noise_scores = []
    y = coords[0][1]
    
    for i in range(len(coords) - 1):
        mid_x = (coords[i][0] + coords[i + 1][0]) / 2
        noise_scores.append(compute_noise_at_midpoint(gray, mid_x, y, radius))
    
    return max(noise_scores) if noise_scores else 0.0


def is_strong_override(best, delta, z, mark_th, margin):
    """Check if strong override conditions are met. v20: loosened to +0.04."""
    return (best >= mark_th + 0.04 and delta >= 3.5 * margin and z >= 2.6)


def is_signal_strong_enough(z, delta, margin):
    """v20: Check if signal is clearly real (skip noise veto)."""
    return (z >= 2.5) or (delta >= 3.2 * margin)


def stability_check_soft(gray, coords, best_idx, radius, dy0=0):
    """Soft stability: 2/3 perturbations must agree."""
    if best_idx >= len(coords):
        return False, []
    
    dy_offsets = [dy0, dy0 + 2, dy0 - 2]
    votes = []
    
    for dy in dy_offsets:
        scores = [score_bubble(gray, cx, cy + dy, radius) for cx, cy in coords]
        if scores:
            votes.append(int(np.argmax(scores)))
    
    if not votes:
        return False, votes
    
    from collections import Counter
    vote_counts = Counter(votes)
    majority_choice, majority_count = vote_counts.most_common(1)[0]
    
    passed = (majority_count >= 2)
    return passed, votes


def find_best_dy_offset(gray, x_centers, y_centers, radius, num_rows=TOP_ROWS_COUNT):
    best_dy = 0
    best_sum = -1
    
    for dy in DY_CANDIDATES:
        total = 0
        for row_idx in range(min(num_rows, len(y_centers))):
            y = y_centers[row_idx] + dy
            scores = [score_bubble(gray, int(x), int(y), radius) for x in x_centers]
            total += max(scores) if scores else 0
        
        if total > best_sum:
            best_sum = total
            best_dy = dy
    
    if best_sum < TOP_ROWS_MIN_SUM:
        return 0, best_sum
    
    return best_dy, best_sum


def process_block(gray, block, grid, choices, thresholds, is_block1=False):
    if grid is None:
        return [], {}
    
    x_centers, y_centers, radius = grid['x_centers'], grid['y_centers'], grid['radius']
    q_start = block['q_start']
    mark_th = thresholds.get('mark_th', MARK_TH_FLOOR)
    blank_th = thresholds.get('blank_th', 0.05)
    margin = thresholds.get('margin', MARGIN_TH_FLOOR)
    
    rows = []
    
    dy_offset = 0
    dy_sum = 0
    if is_block1:
        dy_offset, dy_sum = find_best_dy_offset(gray, x_centers, y_centers, radius, TOP_ROWS_COUNT)
        if DEBUG:
            print(f"    TOP_ROWS_DY={dy_offset}, sum={dy_sum:.3f}")
    
    if DEBUG:
        print(f"    Block {block['name']}: q_start={q_start}, rows={len(y_centers)}")
    
    for row_idx, y_base in enumerate(y_centers):
        if is_block1 and row_idx < TOP_ROWS_COUNT:
            y = y_base + dy_offset
        else:
            y = y_base
        
        scores = []
        coords = []
        
        for col_idx, x in enumerate(x_centers):
            if col_idx >= len(choices):
                break
            scores.append(round(score_bubble(gray, int(x), int(y), radius), 4))
            coords.append((int(x), int(y)))
        
        scores_arr = np.array(scores)
        if len(scores_arr) > 0:
            best_idx = int(np.argmax(scores_arr))
            best = scores_arr[best_idx]
            sorted_scores = np.sort(scores_arr)[::-1]
            second = sorted_scores[1] if len(sorted_scores) > 1 else 0
            row_median = float(np.median(scores_arr))
            row_std = float(np.std(scores_arr)) + 1e-6
            z = (best - row_median) / row_std
            delta = best - second
        else:
            best_idx, best, second, row_median, row_std, z, delta = 0, 0, 0, 0, 1e-6, 0, 0
        
        noise_max = compute_noise_max(gray, coords, radius)
        noise_gap = best - noise_max
        
        if best_idx < len(coords):
            bx, by = coords[best_idx]
            ink_ratio = compute_ink_ratio(gray, bx, by, radius)
        else:
            ink_ratio = 0.0
        
        rows.append({
            'question': q_start + row_idx,
            'row_idx': row_idx,
            'scores': {choices[i]: scores[i] for i in range(len(scores))},
            'scores_list': scores,
            'coords': coords,
            'best': float(best),
            'second': float(second),
            'best_idx': best_idx,
            'best_choice': choices[best_idx] if best_idx < len(choices) else None,
            'delta': float(delta),
            'row_median': row_median,
            'row_std': row_std,
            'z': float(z),
            'block': block['name'],
            'radius': radius,
            'mark_th': mark_th,
            'blank_th': blank_th,
            'margin': margin,
            'noise_max': round(noise_max, 4),
            'noise_gap': round(noise_gap, 4),
            'ink_ratio': round(ink_ratio, 4),
            'rescued': False,
            'rescue_params': None,
            'tags': [],
            'veto_reason': None,
            'signal_strong_enough': False,
            'noise_margin': 0
        })
    
    return rows, {'dy_offset': dy_offset, 'dy_sum': dy_sum}


def compute_thresholds(rows):
    if not rows:
        return {'mark_th': MARK_TH_FLOOR, 'blank_th': 0.05, 'margin': MARGIN_TH_FLOOR}
    
    best_scores = [r['best'] for r in rows]
    deltas = [r['delta'] for r in rows]
    
    scores_u8 = (np.clip(np.array(best_scores), 0, 1) * 255).astype(np.uint8)
    otsu_th, _ = cv2.threshold(scores_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    
    mark_th = max(otsu_th / 255.0, MARK_TH_FLOOR)
    mark_th = min(mark_th, 0.20)
    blank_th = max(mark_th * 0.55, 0.04)
    margin = max(np.percentile(deltas, 35) if len(deltas) > 5 else 0.03, MARGIN_TH_FLOOR)
    margin = min(margin, 0.10)
    
    return {'mark_th': round(mark_th, 4), 'blank_th': round(blank_th, 4), 'margin': round(margin, 4)}


def calibrate_ink_threshold(rows, mark_th, margin):
    """Compute block median ink ratio from strong OK samples."""
    strong_samples = [r['ink_ratio'] for r in rows 
                      if r['best'] >= mark_th + 0.03 and r['delta'] >= 2.5 * margin]
    
    if len(strong_samples) >= 3:
        return float(np.median(strong_samples))
    return None


def apply_decisions(gray, rows, thresholds, faint_ok_enabled, is_empty_block, block_median_ink, choices):
    """First pass decisions with conditional noise veto (v20)."""
    mark_th = thresholds['mark_th']
    blank_th = thresholds['blank_th']
    margin = thresholds['margin']
    faint_margin = max(1.8 * margin, 0.03)
    # v20: relaxed noise margin
    noise_margin = max(0.010, 0.30 * margin)
    
    for r in rows:
        r['noise_margin'] = round(noise_margin, 4)
        
        if is_empty_block:
            r['answer'] = None
            r['confidence'] = 0
            r['status'] = 'EMPTY_BLOCK'
            r['flags'] = ['EMPTY_BLOCK']
            r['tier'] = 'EMPTY_BLOCK'
            r['veto_reason'] = None
            continue
        
        best, delta, z = r['best'], r['delta'], r['z']
        best_choice = r['best_choice']
        best_idx = r['best_idx']
        coords = r['coords']
        radius = r.get('radius', 10)
        noise_gap = r['noise_gap']
        ink_ratio = r['ink_ratio']
        
        tier = 'BLANK'
        would_select = False
        veto_reason = None
        
        if best >= mark_th and delta >= margin and z >= Z_TH_OK:
            would_select = True
            tier = 'OK'
        elif faint_ok_enabled and best >= blank_th and delta >= faint_margin and z >= Z_TH_FAINT:
            would_select = True
            tier = 'FAINT_OK'
        elif best >= blank_th and delta < margin:
            tier = 'MULTI'
            veto_reason = 'BELOW_THRESH'
        elif best >= blank_th and z < Z_TH_OK:
            tier = 'LOW_CONF'
            veto_reason = 'BELOW_THRESH'
        else:
            veto_reason = 'BELOW_THRESH'
        
        # Check strong override and signal strength
        strong_override = is_strong_override(best, delta, z, mark_th, margin)
        signal_strong = is_signal_strong_enough(z, delta, margin)
        r['signal_strong_enough'] = signal_strong
        
        # Stability check for selections
        stability_passed = True
        stability_votes = []
        
        if would_select:
            passed, votes = stability_check_soft(gray, coords, best_idx, radius, dy0=0)
            stability_votes = votes
            if not passed:
                if strong_override or (best >= mark_th + 2 * margin and delta >= 3 * margin):
                    stability_passed = True
                    if tier == 'OK':
                        tier = 'OK_STAB_OVERRIDE'
                else:
                    stability_passed = False
                    tier = 'STABILITY_FAIL'
                    would_select = False
                    veto_reason = 'STAB_FAIL'
        
        # v20: Conditional noise veto (skip if signal_strong_enough)
        noise_vetoed = False
        if would_select and not strong_override and not signal_strong:
            if noise_gap < noise_margin:
                noise_vetoed = True
                tier = 'NV'
                would_select = False
                veto_reason = 'NV'
                r['tags'].append('NV')
        
        # v20: Tag NV* when veto would happen but was skipped
        if would_select and signal_strong and noise_gap < noise_margin:
            r['tags'].append('NV*')
        
        # Relative ink check (with strong override escape)
        ink_failed = False
        if would_select and block_median_ink is not None and not strong_override:
            ink_th = max(0.004, 0.35 * block_median_ink)
            if ink_ratio < ink_th:
                ink_failed = True
                tier = 'INK_REL_FAIL'
                would_select = False
                veto_reason = 'INK_REL_FAIL'
                r['tags'].append('INK_REL_FAIL')
        
        # Apply decision
        if would_select and tier in ('OK', 'OK_STAB_OVERRIDE', 'FAINT_OK'):
            r['answer'] = best_choice
            r['confidence'] = min(100, int((delta / max(best, 1e-6)) * 100))
            r['status'] = tier
            r['flags'] = ['FAINT_OK'] if tier == 'FAINT_OK' else []
            veto_reason = None
        elif tier in ('NV', 'INK_REL_FAIL'):
            r['answer'] = None
            r['confidence'] = int((delta / max(best, 1e-6)) * 100)
            r['status'] = tier
            r['flags'] = [tier]
        elif tier == 'STABILITY_FAIL':
            r['answer'] = None
            r['confidence'] = int((delta / max(best, 1e-6)) * 100)
            r['status'] = 'STABILITY_FAIL'
            r['flags'] = ['STABILITY_FAIL']
        elif tier == 'MULTI':
            r['answer'] = None if STRICT else best_choice
            r['confidence'] = int((delta / max(best, 1e-6)) * 100)
            r['status'] = 'MULTI'
            r['flags'] = ['MULTI_MARK']
        elif tier == 'LOW_CONF':
            r['answer'] = None if STRICT else best_choice
            r['confidence'] = int((delta / max(best, 1e-6)) * 100)
            r['status'] = 'LOW_CONF'
            r['flags'] = ['LOW_CONFIDENCE']
        else:
            r['answer'] = None
            r['confidence'] = 0
            r['status'] = 'BLANK'
            r['flags'] = ['BLANK']
        
        r['tier'] = tier
        r['stability_passed'] = stability_passed
        r['stability_votes'] = stability_votes
        r['strong_override'] = strong_override
        r['veto_reason'] = veto_reason
    
    return rows


def targeted_rescue(gray, row, thresholds, block_median_ink, choices):
    """Targeted rescue with grid search."""
    coords = row['coords']
    radius = row.get('radius', 10)
    
    best_result = None
    best_objective = -999
    
    for r_scale in RESCUE_R_SCALES:
        r_test = radius * r_scale
        for dx in RESCUE_DX:
            for dy in RESCUE_DY:
                new_scores = []
                new_coords = []
                for cx, cy in coords:
                    s = score_bubble(gray, int(cx + dx), int(cy + dy), r_test)
                    new_scores.append(s)
                    new_coords.append((int(cx + dx), int(cy + dy)))
                
                if not new_scores:
                    continue
                
                scores_arr = np.array(new_scores)
                best_idx = int(np.argmax(scores_arr))
                best = scores_arr[best_idx]
                sorted_s = np.sort(scores_arr)[::-1]
                second = sorted_s[1] if len(sorted_s) > 1 else 0
                delta = best - second
                
                row_median = float(np.median(scores_arr))
                row_std = float(np.std(scores_arr)) + 1e-6
                z = (best - row_median) / row_std
                
                noise_max = compute_noise_max(gray, new_coords, r_test)
                noise_gap = best - noise_max
                
                objective = delta + 0.25 * z + 0.10 * noise_gap
                
                if objective > best_objective:
                    best_objective = objective
                    best_result = {
                        'dx': dx, 'dy': dy, 'r_scale': r_scale,
                        'scores': new_scores,
                        'coords': new_coords,
                        'best_idx': best_idx,
                        'best': float(best),
                        'second': float(second),
                        'delta': float(delta),
                        'z': float(z),
                        'noise_max': float(noise_max),
                        'noise_gap': float(noise_gap),
                        'objective': float(objective),
                        'best_choice': choices[best_idx] if best_idx < len(choices) else None
                    }
    
    return best_result


def apply_rescue_pass(gray, rows, thresholds, is_empty_block, block_median_ink, choices):
    """v20: Relaxed rescue with stability requirement."""
    if is_empty_block:
        return rows
    
    mark_th = thresholds['mark_th']
    blank_th = thresholds['blank_th']
    margin = thresholds['margin']
    noise_margin = max(0.010, 0.30 * margin)
    
    for r in rows:
        if r.get('answer') is not None:
            continue
        if r.get('status') == 'MULTI':
            continue
        
        best, delta = r['best'], r['delta']
        radius = r.get('radius', 10)
        
        is_candidate = (best >= blank_th * 0.90 or delta >= 1.5 * margin)
        if not is_candidate:
            continue
        
        rescue_result = targeted_rescue(gray, r, thresholds, block_median_ink, choices)
        if rescue_result is None:
            continue
        
        new_best = rescue_result['best']
        new_delta = rescue_result['delta']
        new_z = rescue_result['z']
        new_coords = rescue_result['coords']
        new_best_idx = rescue_result['best_idx']
        new_choice = rescue_result['best_choice']
        new_noise_gap = rescue_result['noise_gap']
        
        bx, by = new_coords[new_best_idx]
        new_ink_ratio = compute_ink_ratio(gray, bx, by, radius * rescue_result['r_scale'])
        
        strong_override = is_strong_override(new_best, new_delta, new_z, mark_th, margin)
        
        # v20: Require stability for rescue
        stable, votes = stability_check_soft(gray, new_coords, new_best_idx, radius, dy0=0)
        
        # v20: Relaxed thresholds: delta>=1.6*margin, z>=1.8
        accept = False
        if new_best >= blank_th and new_delta >= 1.6 * margin and new_z >= 1.8:
            if new_noise_gap >= noise_margin or strong_override:
                if block_median_ink is None or new_ink_ratio >= max(0.004, 0.35 * block_median_ink) or strong_override:
                    if stable or strong_override:
                        accept = True
        
        if not accept:
            r['tags'].append('CAND')
            continue
        
        r['answer'] = new_choice
        r['best'] = new_best
        r['second'] = rescue_result['second']
        r['delta'] = new_delta
        r['z'] = new_z
        r['best_idx'] = new_best_idx
        r['best_choice'] = new_choice
        r['noise_max'] = rescue_result['noise_max']
        r['noise_gap'] = new_noise_gap
        r['ink_ratio'] = round(new_ink_ratio, 4)
        r['confidence'] = min(100, int((new_delta / max(new_best, 1e-6)) * 100))
        r['status'] = 'RESCUED'
        r['tier'] = 'RESCUED'
        r['flags'] = ['RESCUED']
        r['rescued'] = True
        r['rescue_params'] = {
            'dx': rescue_result['dx'],
            'dy': rescue_result['dy'],
            'r_scale': rescue_result['r_scale'],
            'objective': rescue_result['objective'],
            'stable': stable,
            'override': strong_override
        }
        r['tags'].append('RESCUE')
        r['veto_reason'] = None
    
    return rows


def apply_near_miss_rescue(gray, gray_clahe, rows, thresholds, is_empty_block, block_median_ink, choices):
    """v22: NEAR_MISS_OK tier with gray-consensus and noise veto for rescue."""
    if is_empty_block:
        return rows
    
    mark_th = thresholds['mark_th']
    blank_th = thresholds['blank_th']
    margin = thresholds['margin']
    # v22: Stricter noise margin for rescue
    rescue_noise_margin = max(0.02, 0.45 * margin)
    
    for r in rows:
        if r.get('answer') is not None:
            continue
        
        veto_reason = r.get('veto_reason')
        if veto_reason not in ('BELOW_THRESH', 'INK_REL_FAIL', 'NV', None):
            continue
        
        best, delta, z = r['best'], r['delta'], r['z']
        coords = r['coords']
        radius = r.get('radius', 10)
        best_idx = r['best_idx']
        signal_strong = r.get('signal_strong_enough', False)
        
        # v22: Compute gray and clahe best choices for consensus check
        gray_scores = [score_bubble(gray, cx, cy, radius) for cx, cy in coords]
        clahe_scores = [score_bubble(gray_clahe, cx, cy, radius) for cx, cy in coords] if gray_clahe is not None else gray_scores
        
        choice_gray = choices[int(np.argmax(gray_scores))] if gray_scores else None
        choice_clahe = choices[int(np.argmax(clahe_scores))] if clahe_scores else None
        best_gray = max(gray_scores) if gray_scores else 0
        best_clahe = max(clahe_scores) if clahe_scores else 0
        
        r['best_gray'] = round(best_gray, 4)
        r['best_clahe'] = round(best_clahe, 4)
        r['choice_gray'] = choice_gray
        r['choice_clahe'] = choice_clahe
        
        # v21: NEAR_MISS_OK gating
        gate_a = signal_strong  # z>=2.5 OR delta>=3.2*margin
        gate_b = z >= 2.3 and delta >= 2.4 * margin
        close_to_mark = best >= mark_th - 0.02
        
        if not (gate_a or gate_b):
            continue
        if not close_to_mark:
            continue
        if best < blank_th:
            continue
        
        # If NV was veto_reason, only allow if signal_strong
        if veto_reason == 'NV' and not signal_strong:
            r['tags'].append('CAND_FAIL(NV)')
            continue
        
        # v22: Gray-consensus check
        if choice_gray != choice_clahe:
            r['tags'].append('CLAHE_FLIP')
            r['veto_reason'] = 'CLAHE_FLIP'
            continue
        
        # v22: Noise veto for rescue (compute noise_gap)
        noise_max = compute_noise_max(gray, coords, radius)
        noise_gap = best - noise_max
        very_strong = z >= 3.0 and delta >= 3.5 * margin
        
        if noise_gap < rescue_noise_margin and not very_strong:
            r['tags'].append('NV_RESCUE_FAIL')
            r['veto_reason'] = 'NV_RESCUE'
            continue
        
        # Stability check
        stable, votes = stability_check_soft(gray, coords, best_idx, radius, dy0=0)
        if not stable:
            r['tags'].append('CAND_FAIL(STAB)')
            continue
        
        # Accept as NEAR_MISS_OK
        r['answer'] = r['best_choice']
        r['confidence'] = min(100, int((delta / max(best, 1e-6)) * 100))
        r['status'] = 'NEAR_MISS_OK'
        r['tier'] = 'NEAR_MISS_OK'
        r['flags'] = ['NEAR_MISS_OK']
        r['veto_reason'] = None
        r['tags'].append('NEAR_MISS_OK')
        r['clahe_used'] = False
        r['clahe_enabled'] = (best_gray >= mark_th - 0.015)
    
    # v22: Expanded micro-recenter for remaining near-miss candidates with bounded CLAHE
    for r in rows:
        if r.get('answer') is not None:
            continue
        
        veto_reason = r.get('veto_reason')
        if veto_reason not in ('BELOW_THRESH', 'INK_REL_FAIL', 'NV', None, 'CLAHE_FLIP', 'NV_RESCUE'):
            continue
        
        best_orig = r['best']
        coords = r['coords']
        radius = r.get('radius', 10)
        
        # Only rescue candidates close to threshold
        if best_orig < blank_th * 0.9:
            continue
        
        # Expanded search with bounded CLAHE blend
        best_result = None
        best_objective = -999
        any_clahe_used = False
        
        for r_scale in [0.92, 1.00, 1.08]:
            r_test = radius * r_scale
            for dx in [-6, -4, -2, 0, 2, 4, 6]:
                for dy in [-6, -4, -2, 0, 2, 4, 6]:
                    new_coords = [(int(cx + dx), int(cy + dy)) for cx, cy in coords]
                    
                    # v22: Get both gray and clahe scores for consensus
                    gray_scores = [score_bubble(gray, cx, cy, r_test) for cx, cy in new_coords]
                    clahe_scores = [score_bubble(gray_clahe, cx, cy, r_test) for cx, cy in new_coords] if gray_clahe is not None else gray_scores
                    
                    choice_gray_idx = int(np.argmax(gray_scores))
                    choice_clahe_idx = int(np.argmax(clahe_scores))
                    
                    # v22: Skip if gray and clahe disagree (gray-consensus)
                    if choice_gray_idx != choice_clahe_idx:
                        continue
                    
                    best_gray = gray_scores[choice_gray_idx]
                    
                    # v22: Bounded CLAHE blend
                    clahe_enabled = (best_gray >= mark_th - 0.015)
                    if clahe_enabled:
                        new_scores = [0.75 * gs + 0.25 * cs for gs, cs in zip(gray_scores, clahe_scores)]
                    else:
                        new_scores = gray_scores
                    
                    scores_arr = np.array(new_scores)
                    new_best_idx = int(np.argmax(scores_arr))
                    new_best = scores_arr[new_best_idx]
                    sorted_s = np.sort(scores_arr)[::-1]
                    new_second = sorted_s[1] if len(sorted_s) > 1 else 0
                    new_delta = new_best - new_second
                    
                    row_median = float(np.median(scores_arr))
                    row_std = float(np.std(scores_arr)) + 1e-6
                    new_z = (new_best - row_median) / row_std
                    
                    noise_max = compute_noise_max(gray, new_coords, r_test)
                    noise_gap = new_best - noise_max
                    
                    objective = new_delta + 0.25 * new_z + 0.10 * noise_gap
                    
                    if objective > best_objective:
                        best_objective = objective
                        best_result = {
                            'dx': dx, 'dy': dy, 'r_scale': r_scale,
                            'coords': new_coords, 'best_idx': new_best_idx,
                            'best': new_best, 'second': new_second,
                            'delta': new_delta, 'z': new_z,
                            'noise_gap': noise_gap, 'objective': objective,
                            'best_gray': best_gray,
                            'clahe_enabled': clahe_enabled,
                            'best_choice': choices[new_best_idx] if new_best_idx < len(choices) else None
                        }
                        any_clahe_used = clahe_enabled
        
        if best_result is None:
            continue
        
        new_best = best_result['best']
        new_delta = best_result['delta']
        new_z = best_result['z']
        new_coords = best_result['coords']
        new_best_idx = best_result['best_idx']
        noise_gap = best_result['noise_gap']
        
        # v21 gating for micro-recenter rescue
        new_signal_strong = (new_z >= 2.5) or (new_delta >= 3.2 * margin)
        gate_a = new_signal_strong
        gate_b = new_z >= 2.3 and new_delta >= 2.4 * margin
        close_to_mark = new_best >= mark_th - 0.02
        
        if not (gate_a or gate_b):
            r['tags'].append('CAND_FAIL(GATE)')
            continue
        if not close_to_mark:
            r['tags'].append('CAND_FAIL(MARK)')
            continue
        if new_best < blank_th:
            continue
        
        # v22: Noise veto for rescue
        very_strong = new_z >= 3.0 and new_delta >= 3.5 * margin
        if noise_gap < rescue_noise_margin and not very_strong:
            r['tags'].append('NV_RESCUE_FAIL')
            continue
        
        # Stability check
        stable, votes = stability_check_soft(gray, new_coords, new_best_idx, radius, dy0=0)
        if not stable:
            r['tags'].append('CAND_FAIL(STAB)')
            continue
        
        # Accept
        r['answer'] = best_result['best_choice']
        r['best'] = new_best
        r['second'] = best_result['second']
        r['delta'] = new_delta
        r['z'] = new_z
        r['best_idx'] = new_best_idx
        r['best_choice'] = best_result['best_choice']
        r['noise_gap'] = noise_gap
        r['confidence'] = min(100, int((new_delta / max(new_best, 1e-6)) * 100))
        r['status'] = 'NEAR_MISS_OK'
        r['tier'] = 'NEAR_MISS_OK'
        r['flags'] = ['NEAR_MISS_OK']
        r['rescued'] = True
        r['rescue_params'] = {
            'dx': best_result['dx'], 'dy': best_result['dy'],
            'r_scale': best_result['r_scale'], 'objective': best_result['objective']
        }
        r['veto_reason'] = None
        r['tags'].append('NEAR_MISS_OK')
        r['clahe_used'] = any_clahe_used
        r['clahe_enabled'] = best_result.get('clahe_enabled', False)
        r['best_gray'] = round(best_result.get('best_gray', 0), 4)
    
    return rows


def create_preview(warped, blocks, all_rows, choices, all_thresholds, empty_blocks, debug_dir=None):
    preview = cv2.cvtColor(warped, cv2.COLOR_GRAY2BGR) if len(warped.shape) == 2 else warped.copy()
    
    colors = [(255, 0, 255), (0, 255, 255), (255, 255, 0)]
    
    for i, b in enumerate(blocks):
        cv2.rectangle(preview, (int(b['x_min']-20), int(b['y_min']-20)), 
                      (int(b['x_max']+20), int(b['y_max']+20)), colors[i%3], 2)
        
        if b['name'] in empty_blocks:
            cv2.putText(preview, "EMPTY", (int(b['x_min']), int(b['y_min']-5)), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 2)
    
    if DEBUG and all_thresholds:
        for i, (bn, th) in enumerate(all_thresholds.items()):
            m_ink = th.get('median_ink')
            ink_str = f" ink={m_ink:.3f}" if m_ink else ""
            txt = f"{bn}: m={th['mark_th']:.2f}{ink_str}"
            cv2.putText(preview, txt, (10, 16+i*14), cv2.FONT_HERSHEY_SIMPLEX, 0.30, (0, 0, 0), 1)
    
    for r in all_rows:
        coords, chosen, status = r.get('coords', []), r.get('answer'), r.get('status', 'BLANK')
        row_idx = r.get('row_idx', 0)
        rescued = r.get('rescued', False)
        tags = r.get('tags', [])
        veto_reason = r.get('veto_reason')
        signal_strong = r.get('signal_strong_enough', False)
        
        if coords and DEBUG:
            first_x, first_y = coords[0]
            cv2.putText(preview, f"{(row_idx+1):02d}", (int(first_x)-45, int(first_y)+4), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.25, (0, 0, 100), 1)
            
            if row_idx < 15:
                best_val = r.get('best', 0)
                delta_val = r.get('delta', 0)
                z_val = r.get('z', 0)
                noise_gap = r.get('noise_gap', 0)
                ink = r.get('ink_ratio', 0)
                
                tag_str = ','.join(tags) if tags else ''
                if rescued:
                    params = r.get('rescue_params', {})
                    tag_str = f"R({params.get('dx',0)},{params.get('dy',0)})"
                
                txt = f"b={best_val:.2f} d={delta_val:.2f} z={z_val:.1f} ng={noise_gap:.2f} {tag_str}"
                cv2.putText(preview, txt, (int(first_x)+50, int(first_y)+4), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.12, (50, 50, 50), 1)
        
        for i, (cx, cy) in enumerate(coords):
            choice = choices[i] if i < len(choices) else '?'
            if chosen == choice:
                if rescued:
                    color = (200, 200, 0)  # Teal
                elif status in ('OK', 'OK_STAB_OVERRIDE'):
                    color = (0, 255, 0)  # Green
                elif status == 'FAINT_OK':
                    color = (0, 165, 255)  # Orange
                else:
                    color = (0, 255, 255)
                th = 3
            elif status in ('NV', 'INK_REL_FAIL') and i == r.get('best_idx', -1):
                color = (0, 0, 255)  # Red ring
                th = 2
            elif status == 'LOW_CONF' and i == r.get('best_idx', -1):
                color = (0, 255, 255)  # Yellow ring
                th = 2
            elif status == 'STABILITY_FAIL' and i == r.get('best_idx', -1):
                color = (128, 0, 128)
                th = 2
            else:
                color, th = (128, 128, 128), 1
            cv2.circle(preview, (int(cx), int(cy)), 10, color, th)
    
    if debug_dir:
        cv2.imwrite(os.path.join(debug_dir, '06_preview.png'), preview)
    return preview


def process(input_path, template_json, output_dir):
    start_time = time.time()
    
    try:
        template = json.loads(template_json)
    except:
        with open(template_json, 'r', encoding='utf-8') as f:
            template = json.load(f)
    
    config = template.get('config', template)
    template_key = template.get('key', 'unknown')
    page_w = config.get('page', {}).get('width', config.get('page', {}).get('w', DEFAULT_PAGE_W))
    page_h = config.get('page', {}).get('height', config.get('page', {}).get('h', DEFAULT_PAGE_H))
    choices = config.get('choices', ['A', 'B', 'C', 'D', 'E'])
    
    debug_dir = None
    if DEBUG:
        debug_dir = os.path.join(output_dir, 'debug')
        os.makedirs(debug_dir, exist_ok=True)
        print(f"OMR v21: {input_path}, Strict={STRICT}")
    
    meta = {'templateKey': template_key, 'expectedQuestionCount': EXPECTED_QUESTION_COUNT,
            'pageSize': [page_w, page_h], 'strictMode': STRICT, 'version': 'v21'}
    warnings = []
    
    img = load_image(input_path)
    warped_rough, _ = rough_page_warp(img, page_w, page_h, debug_dir)
    warped, corners_ok, warn = fine_warp_with_corners(warped_rough, page_w, page_h, debug_dir)
    meta['cornerMarkersFound'] = corners_ok
    if warn:
        warnings.append(warn)
    
    gray = cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY) if len(warped.shape) == 3 else warped
    
    # v21: Create CLAHE image for rescue scoring
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    gray_clahe = clahe.apply(gray)
    
    circles = detect_circles(gray, debug_dir)
    meta['totalCircles'] = len(circles)
    
    answer_circles = isolate_answer_circles(circles, page_w, page_h)
    blocks = split_into_blocks(answer_circles, page_w)
    meta['blocksDetected'] = len(blocks)
    
    if DEBUG:
        print(f"  Circles: {len(answer_circles)}, Blocks: {len(blocks)}")
    
    all_rows = []
    all_thresholds = {}
    empty_blocks = set()
    
    for block in blocks:
        is_block1 = block['name'] == 'block1'
        grid = build_grid_fixed_rows(block, expected_rows=ROWS_PER_BLOCK)
        
        initial_thresholds = {'mark_th': MARK_TH_FLOOR, 'blank_th': 0.05, 'margin': MARGIN_TH_FLOOR}
        rows, rescue_info = process_block(gray, block, grid, choices, initial_thresholds, is_block1=is_block1)
        
        th = compute_thresholds(rows)
        th.update(rescue_info)
        
        for r in rows:
            r['mark_th'] = th['mark_th']
            r['blank_th'] = th['blank_th']
            r['margin'] = th['margin']
        
        rows, rescue_info = process_block(gray, block, grid, choices, th, is_block1=is_block1)
        
        strong_count = sum(1 for r in rows if r['best'] >= th['mark_th'] and r['delta'] >= th['margin'] and r['z'] >= Z_TH_OK)
        faint_enabled = strong_count >= MIN_STRONG_MARKS_FOR_FAINT
        is_empty_block = strong_count < MIN_STRONG_FOR_EMPTY_BLOCK
        
        if is_empty_block:
            empty_blocks.add(block['name'])
        
        block_median_ink = calibrate_ink_threshold(rows, th['mark_th'], th['margin']) if not is_empty_block else None
        
        th['strong_count'] = strong_count
        th['faint_enabled'] = faint_enabled
        th['is_empty'] = is_empty_block
        th['median_ink'] = block_median_ink
        all_thresholds[block['name']] = th
        
        if DEBUG:
            ink_str = f" ink={block_median_ink:.3f}" if block_median_ink else ""
            print(f"  {block['name']}: m={th['mark_th']:.3f} strong={strong_count} empty={is_empty_block}{ink_str}")
        
        rows = apply_decisions(gray, rows, th, faint_enabled, is_empty_block, block_median_ink, choices)
        rows = apply_rescue_pass(gray, rows, th, is_empty_block, block_median_ink, choices)
        rows = apply_near_miss_rescue(gray, gray_clahe, rows, th, is_empty_block, block_median_ink, choices)
        
        all_rows.extend(rows)
    
    all_rows.sort(key=lambda r: r['question'])
    
    existing = {r['question'] for r in all_rows}
    for q in range(1, EXPECTED_QUESTION_COUNT + 1):
        if q not in existing:
            all_rows.append({
                'question': q, 'answer': None, 'confidence': 0, 'scores': {},
                'flags': ['BLANK', 'NOT_DETECTED'], 'status': 'NOT_DETECTED', 
                'block': 'unknown', 'tier': 'NOT_DETECTED', 'tags': [],
                'veto_reason': None, 'signal_strong_enough': False
            })
    all_rows.sort(key=lambda r: r['question'])
    all_rows = all_rows[:EXPECTED_QUESTION_COUNT]
    
    preview = create_preview(warped, blocks, all_rows, choices, all_thresholds, empty_blocks, debug_dir)
    preview_path = os.path.join(output_dir, 'preview.png')
    cv2.imwrite(preview_path, preview)
    
    ok = sum(1 for r in all_rows if r.get('status', '').startswith('OK'))
    faint = sum(1 for r in all_rows if r.get('status') == 'FAINT_OK')
    answered = sum(1 for r in all_rows if r.get('answer'))
    blank = sum(1 for r in all_rows if r.get('status') in ('BLANK', 'NOT_DETECTED', 'EMPTY_BLOCK'))
    multi = sum(1 for r in all_rows if r.get('status') == 'MULTI')
    low_conf = sum(1 for r in all_rows if r.get('status') == 'LOW_CONF')
    stab_fail = sum(1 for r in all_rows if r.get('status') == 'STABILITY_FAIL')
    nv = sum(1 for r in all_rows if r.get('status') == 'NV')
    ink_fail = sum(1 for r in all_rows if r.get('status') == 'INK_REL_FAIL')
    rescued = sum(1 for r in all_rows if r.get('rescued'))
    
    processing_ms = int((time.time() - start_time) * 1000)
    
    if DEBUG:
        print(f"  OK={ok}, FAINT_OK={faint}, BLANK={blank}, MULTI={multi}, LOW_CONF={low_conf}")
        print(f"  STAB_FAIL={stab_fail}, NV={nv}, INK_FAIL={ink_fail}, RESCUED={rescued}")
        print(f"  Total answered: {answered}, Processing: {processing_ms}ms")
        print(f"  Empty blocks: {list(empty_blocks)}")
    
    meta['processingMs'] = processing_ms
    meta['thresholds'] = all_thresholds
    meta['emptyBlocks'] = list(empty_blocks)
    
    output_answers = [{
        'question': r['question'], 'answer': r.get('answer'), 'confidence': r.get('confidence', 0),
        'scores': r.get('scores', {}), 'flags': r.get('flags', []), 'block': r.get('block'),
        'status': r.get('status'), 'best': round(r.get('best', 0), 4), 
        'second': round(r.get('second', 0), 4), 'delta': round(r.get('delta', 0), 4), 
        'z': round(r.get('z', 0), 2), 'tier': r.get('tier', 'UNKNOWN'),
        'noise_max': r.get('noise_max', 0), 'noise_gap': r.get('noise_gap', 0),
        'noise_margin': r.get('noise_margin', 0),
        'ink_ratio': r.get('ink_ratio', 0),
        'rescued': r.get('rescued', False),
        'rescue_params': r.get('rescue_params'),
        'tags': r.get('tags', []),
        'veto_reason': r.get('veto_reason'),
        'signal_strong_enough': r.get('signal_strong_enough', False),
        'mark_th': r.get('mark_th', 0), 'blank_th': r.get('blank_th', 0), 'margin': r.get('margin', 0)
    } for r in all_rows]
    
    result = {
        'templateKey': template_key, 'answers': output_answers, 'warnings': warnings,
        'summary': {'total': len(output_answers), 'answered': answered, 'ok': ok, 'faintOk': faint,
                    'blank': blank, 'multiMarked': multi, 'lowConfidence': low_conf,
                    'stabFail': stab_fail, 'noiseVeto': nv, 'inkRelFail': ink_fail, 
                    'rescued': rescued, 'emptyBlocks': list(empty_blocks)},
        'meta': meta
    }
    
    result_path = os.path.join(output_dir, 'result.json')
    with open(result_path, 'w', encoding='utf-8') as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    
    return {'success': True, 'resultPath': result_path, 'previewPath': preview_path, 'debugDir': debug_dir}


def main():
    if len(sys.argv) < 4:
        print(json.dumps({'error': 'Usage: python worker.py <input> <template> <output_dir>'}))
        sys.exit(1)
    
    os.makedirs(sys.argv[3], exist_ok=True)
    try:
        print(json.dumps(process(sys.argv[1], sys.argv[2], sys.argv[3])))
    except Exception as e:
        print(json.dumps({'error': str(e), 'traceback': traceback.format_exc()}))
        sys.exit(1)


if __name__ == '__main__':
    main()
