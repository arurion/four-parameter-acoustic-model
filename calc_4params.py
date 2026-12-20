#!/usr/bin/env python3
"""4パラメータ音響モデルの参照実装。

会話ログ最終版SVG (JavaScript) の計算式をそのまま Python へ移したもの。
定数はすべて暫定値であり、聴感実験による較正は未実施。
使い方: python3 calc_4params.py
"""
import math

F_BASE = 261.63  # 粗さ計算の基準周波数 (Hz)

def purity(freqs):
    """純正度 P (0-100)。整数倍音列への当てはまりの良さ。"""
    k = len(freqs); best = 0.0
    for n1 in range(1, 601):
        err_sq = 0.0; prod = 1
        for f in freqs:
            val = n1 * f; nj = round(val)
            cents = 1200 * math.log2(val / nj)
            err_sq += cents * cents; prod *= nj
        rms = math.sqrt(err_sq / k); n_mean = prod ** (1 / k)
        h = 1 / (1 + 0.15 * max(0.0, n_mean - 1) ** 0.65)
        m = math.exp(-rms * rms / (2 * 8 * 8))
        best = max(best, h * m)
    return round(best * 100)

def timbre(freqs, inharmonic=False):
    """音色度 T (0-99)。1つの音色への融合しやすさ。"""
    span = math.log2(freqs[-1] / freqs[0])
    s = 1 - math.exp(-0.7 * span * span)
    jump = min(1.0, math.log2(freqs[1] / freqs[0]))
    raw = 0.65 * s + 0.35 * jump
    if inharmonic: raw *= 0.88
    return min(99, round(raw * 100))

def roughness(freqs, inharmonic=False):
    """濁り度。(R_raw, R_log) を返す。Sethares型粗さ曲線の全ペア加算。"""
    partials = []
    if inharmonic:
        for j, f in enumerate(freqs):
            partials.append((j, F_BASE * f, 1 / (1 + 0.4 * j)))
    else:
        for j, f in enumerate(freqs):
            for m in (1, 2, 3):
                partials.append((j, F_BASE * f * m, 1 / m))
    total = 0.0
    for a in range(len(partials)):
        for b in range(a + 1, len(partials)):
            src1, hz1, amp1 = partials[a]; src2, hz2, amp2 = partials[b]
            if src1 == src2: continue
            f_min = min(hz1, hz2); df = abs(hz2 - hz1)
            if df < 0.1: continue
            x = 0.24 / (0.021 * f_min + 19) * df
            curve = max(0.0, 5.531 * (math.exp(-3.5 * x) - math.exp(-5.75 * x)))
            total += math.sqrt(amp1 * amp2) * curve
    return total, math.log2(1 + total)

def spectrum_width(freqs, step=5, sigma=16.0):
    """仮想基音スペクトラムの実効幅 W (cents)。"""
    scores = []
    for i in range(1200 // step):
        c = i * step; best = 0.0
        for octave in range(5):
            f0 = 2 ** (c / 1200 - octave)
            if f0 > 1.03: continue
            total = 0.0
            for f in freqs:
                ratio = f / f0; nj = round(ratio)
                if nj < 1 or nj > 16: continue
                err = 1200 * math.log2(ratio / nj)
                total += math.exp(-err * err / (2 * sigma * sigma)) / nj ** 0.25
            best = max(best, total)
        scores.append(best)
    max_s = max(scores)
    exps = [math.exp(14.0 * (s / max_s - 1)) for s in scores]
    total = sum(exps); probs = [e / total for e in exps]
    entropy = -sum(p * math.log(p) for p in probs if p > 1e-12)
    return step * math.exp(entropy)

W0 = spectrum_width([1, 2, 3, 4])

def metrics(freqs, inharmonic=False):
    width = spectrum_width(freqs)
    u = max(1.0, width / W0)
    stability = round(math.exp(-0.32 * (u - 1.0)) * 100)
    raw, r_log = roughness(freqs, inharmonic)
    return purity(freqs), timbre(freqs, inharmonic), stability, u, raw, r_log

def from_ratios(ratios): return [r / ratios[0] for r in ratios]
def from_cents(cents): return [2 ** (c / 1200) for c in cents]

EXAMPLES = [
    ("自然倍音 1:2:3:4", from_ratios([1, 2, 3, 4]), False),
    ("長三和音 4:5:6", from_ratios([4, 5, 6]), False),
    ("短三和音 10:12:15", from_ratios([10, 12, 15]), False),
    ("セプティマルマイナー 6:7:9", from_ratios([6, 7, 9]), False),
    ("調和7th 4:5:6:7", from_ratios([4, 5, 6, 7]), False),
    ("オープン 2:3:5:7", from_ratios([2, 3, 5, 7]), False),
    ("M7 8:10:12:15", from_ratios([8, 10, 12, 15]), False),
    ("add9 8:9:10:12", from_ratios([8, 9, 10, 12]), False),
    ("m7 10:12:15:18", from_ratios([10, 12, 15, 18]), False),
    ("m7(add4) 密集", from_cents([0, 315.6, 498.0, 702.0, 1017.6]), False),
    ("m7(11) オープン", from_cents([0, 315.6, 702.0, 1017.6, 1698.0]), False),
    ("aug (12平均律)", from_cents([0, 400, 800]), False),
    ("dim7 (12平均律)", from_cents([0, 300, 600, 900]), False),
    ("長三和音 (12平均律)", from_cents([0, 400, 700]), False),
    ("半音クラスター (4音)", from_cents([0, 100, 200, 300]), False),
    ("鐘・金属音 (非整数倍音)", [1, 2.756, 5.404, 8.933], True),
]

if __name__ == "__main__":
    print(f"基準実効幅 W0 = {W0:.2f} cents\n")
    print("| 例 | 純正度P | 音色度T | 安定度 | 選択肢数U | R_raw | R_log |")
    print("|---|---:|---:|---:|---:|---:|---:|")
    for name, freqs, inh in EXAMPLES:
        p, t, stab, u, raw, r_log = metrics(freqs, inh)
        print(f"| {name} | {p} | {t} | {stab} | {u:.2f} | {raw:.2f} | {r_log:.2f} |")
