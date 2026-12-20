#!/usr/bin/env python3
"""4パラメータ音響モデルの参照実装。

会話ログ最終版SVG (JavaScript) の計算式をそのまま Python へ移したものに、
楽器の音色（部分音列）と 11-limit までの和音プリセットを追加した版。
定数はすべて暫定値であり、聴感実験による較正は未実施。
楽器の部分音構成は各楽器の典型的な倍音構成の近似であり、実測値ではない。
使い方: python3 calc_4params.py
"""
import math

F_BASE = 261.63  # 粗さ計算の基準周波数 (Hz)

# 楽器の音色 = 部分音列 [(基音に対する周波数比, 振幅), ...]。
# 濁り度 R の部分音展開と、音色度 T の非整数倍音係数に使う。
# 試聴の波形も同じ部分音列を使う（エンベロープは JS 側のみ）。
def _piano_partials():
    # ピアノ弦の非調和性: f_n = n*f*sqrt(1 + B*n^2), B=0.0004（近似）
    return [(n * math.sqrt(1 + 0.0004 * n * n), 1 / n ** 1.3) for n in range(1, 9)]

INSTRUMENTS = {
    "standard": ("標準（1–3倍音）", [(1, 1), (2, 1 / 2), (3, 1 / 3)]),
    "sine":     ("純音（サイン波）", [(1, 1)]),
    "piano":    ("ピアノ", _piano_partials()),
    "organ":    ("オルガン", [(n, a) for n, a in enumerate(
                    [1, 0.7, 0.45, 0.3, 0.18, 0.12, 0.07, 0.05], start=1)]),
    "strings":  ("弦楽器（弓）", [(n, 1 / n) for n in range(1, 11)]),
    "flute":    ("フルート", [(1, 1), (2, 0.35), (3, 0.1), (4, 0.03)]),
    "clarinet": ("クラリネット", [(n, 1 / n) for n in (1, 3, 5, 7, 9)]),
    "trumpet":  ("トランペット", [(n, a) for n, a in enumerate(
                    [0.6, 0.85, 1, 0.9, 0.65, 0.45, 0.3, 0.18], start=1)]),
    "guitar":   ("ギター（撥弦）", [(n, 1 / n ** 1.6) for n in range(1, 9)]),
    "marimba":  ("マリンバ", [(1, 1), (3.9, 0.4), (9.8, 0.15)]),
    "bell":     ("鐘（非整数倍音）", [(1, 1), (2.756, 0.6), (5.404, 0.4), (8.933, 0.25)]),
}

# 楽器間で総パワーを揃える正規化。標準（1-3倍音）のパワーを基準にし、
# 部分音の多い楽器ほど濁り度が膨らむだけ、という偏りを避ける。
_POWER_REF = sum(a * a for _, a in INSTRUMENTS["standard"][1])
for _key, (_name, _partials) in list(INSTRUMENTS.items()):
    _scale = math.sqrt(_POWER_REF / sum(a * a for _, a in _partials))
    INSTRUMENTS[_key] = (_name, [(r, a * _scale) for r, a in _partials])

def inharmonicity(partials):
    """部分音の整数倍音からのズレの振幅加重平均 [cents]。"""
    total_amp = sum(amp for _, amp in partials)
    dev = 0.0
    for ratio, amp in partials:
        nj = max(1, round(ratio))
        dev += amp * abs(1200 * math.log2(ratio / nj))
    return dev / total_amp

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

def timbre(freqs, instrument="standard"):
    """音色度 T (0-99)。1つの音色への融合しやすさ。

    配置の広がりで決まる値に、楽器の非整数倍音の度合いによる
    係数 exp(-0.002 * ズレ[cents]) を掛ける（鐘で約0.88、整数倍音の
    楽器ではほぼ1）。
    """
    span = math.log2(freqs[-1] / freqs[0])
    s = 1 - math.exp(-0.7 * span * span)
    jump = min(1.0, math.log2(freqs[1] / freqs[0]))
    raw = 0.65 * s + 0.35 * jump
    raw *= math.exp(-0.002 * inharmonicity(INSTRUMENTS[instrument][1]))
    return min(99, round(raw * 100))

def roughness(freqs, instrument="standard"):
    """濁り度。(R_raw, R_log) を返す。Sethares型粗さ曲線の全ペア加算。

    各構成音を楽器の部分音列へ展開し、異なる構成音の部分音同士の
    ペアについて加算する（同一構成音内のペアは除く）。
    """
    partials = []
    for j, f in enumerate(freqs):
        for ratio, amp in INSTRUMENTS[instrument][1]:
            partials.append((j, F_BASE * f * ratio, amp))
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

def metrics(freqs, instrument="standard"):
    width = spectrum_width(freqs)
    u = max(1.0, width / W0)
    stability = round(math.exp(-0.32 * (u - 1.0)) * 100)
    raw, r_log = roughness(freqs, instrument)
    return purity(freqs), timbre(freqs, instrument), stability, u, raw, r_log

def from_ratios(ratios): return [r / ratios[0] for r in ratios]
def from_cents(cents): return [2 ** (c / 1200) for c in cents]

# (グループ, 名前, 周波数比, 推奨楽器)
EXAMPLES = [
    ("基本", "自然倍音 1:2:3:4", from_ratios([1, 2, 3, 4]), "standard"),
    # --- 3-limit（素因数が 2,3 のみ） ---
    ("3-limit", "完全五度 2:3", from_ratios([2, 3]), "standard"),
    ("3-limit", "完全四度 3:4", from_ratios([3, 4]), "standard"),
    ("3-limit", "sus4 6:8:9", from_ratios([6, 8, 9]), "standard"),
    ("3-limit", "sus2 8:9:12", from_ratios([8, 9, 12]), "standard"),
    ("3-limit", "五度堆積 4:6:9", from_ratios([4, 6, 9]), "standard"),
    ("3-limit", "四度堆積 9:12:16", from_ratios([9, 12, 16]), "standard"),
    ("3-limit", "ピタゴラス長三和音 64:81:96", from_ratios([64, 81, 96]), "standard"),
    ("3-limit", "ピタゴラス短三和音 54:64:81", from_ratios([54, 64, 81]), "standard"),
    ("3-limit", "ピタゴラスm7 54:64:81:96", from_ratios([54, 64, 81, 96]), "standard"),
    # --- 5-limit（素因数が 2,3,5 のみ） ---
    ("5-limit", "長三和音 4:5:6", from_ratios([4, 5, 6]), "standard"),
    ("5-limit", "短三和音 10:12:15", from_ratios([10, 12, 15]), "standard"),
    ("5-limit", "増三和音 16:20:25", from_ratios([16, 20, 25]), "standard"),
    ("5-limit", "減三和音 45:54:64", from_ratios([45, 54, 64]), "standard"),
    ("5-limit", "M7 8:10:12:15", from_ratios([8, 10, 12, 15]), "standard"),
    ("5-limit", "m7 10:12:15:18", from_ratios([10, 12, 15, 18]), "standard"),
    ("5-limit", "属七（9/5型）20:25:30:36", from_ratios([20, 25, 30, 36]), "standard"),
    ("5-limit", "長6 12:15:18:20", from_ratios([12, 15, 18, 20]), "standard"),
    ("5-limit", "短6 30:36:45:50", from_ratios([30, 36, 45, 50]), "standard"),
    ("5-limit", "add9 8:9:10:12", from_ratios([8, 9, 10, 12]), "standard"),
    ("5-limit", "M9 8:9:10:12:15", from_ratios([8, 9, 10, 12, 15]), "standard"),
    ("5-limit", "m9 20:24:30:36:45", from_ratios([20, 24, 30, 36, 45]), "standard"),
    ("5-limit", "半減七 45:54:64:81", from_ratios([45, 54, 64, 81]), "standard"),
    # --- 7-limit（素因数に 7 を含む） ---
    ("7-limit", "調和7th 4:5:6:7", from_ratios([4, 5, 6, 7]), "standard"),
    ("7-limit", "オープン 2:3:5:7", from_ratios([2, 3, 5, 7]), "standard"),
    ("7-limit", "セプティマルマイナー 6:7:9", from_ratios([6, 7, 9]), "standard"),
    ("7-limit", "セプティマルm7 12:14:18:21", from_ratios([12, 14, 18, 21]), "standard"),
    ("7-limit", "サブメジャー 14:18:21", from_ratios([14, 18, 21]), "standard"),
    ("7-limit", "セプティマルsus4 14:16:21", from_ratios([14, 16, 21]), "standard"),
    ("7-limit", "属七・五度省略 4:5:7", from_ratios([4, 5, 7]), "standard"),
    ("7-limit", "半減七 5:6:7:9", from_ratios([5, 6, 7, 9]), "standard"),
    ("7-limit", "減七 30:35:42:50", from_ratios([30, 35, 42, 50]), "standard"),
    ("7-limit", "調和9th 8:9:10:12:14", from_ratios([8, 9, 10, 12, 14]), "standard"),
    # --- 11-limit（素因数に 11 を含む） ---
    ("11-limit", "11th倍音和音 8:9:10:11", from_ratios([8, 9, 10, 11]), "standard"),
    ("11-limit", "長三和音+11th密集 8:10:11:12", from_ratios([8, 10, 11, 12]), "standard"),
    ("11-limit", "中立三度 18:22:27", from_ratios([18, 22, 27]), "standard"),
    ("11-limit", "中立三度m7 18:22:27:33", from_ratios([18, 22, 27, 33]), "standard"),
    ("11-limit", "11/8増四度 8:11:12", from_ratios([8, 11, 12]), "standard"),
    ("11-limit", "11/8+調和7th 8:11:14", from_ratios([8, 11, 14]), "standard"),
    ("11-limit", "中立二度 10:11:15", from_ratios([10, 11, 15]), "standard"),
    ("11-limit", "中立七度 6:9:11", from_ratios([6, 9, 11]), "standard"),
    ("11-limit", "11-limit三和音 11:14:18", from_ratios([11, 14, 18]), "standard"),
    ("11-limit", "セプティマル+11th 6:7:9:11", from_ratios([6, 7, 9, 11]), "standard"),
    ("11-limit", "調和7th+11th 4:5:6:7:11", from_ratios([4, 5, 6, 7, 11]), "standard"),
    ("11-limit", "オープン 2:3:5:7:11", from_ratios([2, 3, 5, 7, 11]), "standard"),
    # --- その他・比較 ---
    ("その他・比較", "m7(add4) 密集", from_cents([0, 315.6, 498.0, 702.0, 1017.6]), "standard"),
    ("その他・比較", "m7(11) オープン", from_cents([0, 315.6, 702.0, 1017.6, 1698.0]), "standard"),
    ("その他・比較", "aug (12平均律)", from_cents([0, 400, 800]), "standard"),
    ("その他・比較", "dim7 (12平均律)", from_cents([0, 300, 600, 900]), "standard"),
    ("その他・比較", "長三和音 (12平均律)", from_cents([0, 400, 700]), "standard"),
    ("その他・比較", "半音クラスター (4音)", from_cents([0, 100, 200, 300]), "standard"),
    ("その他・比較", "鐘・金属音 (非整数倍音)", [1, 2.756, 5.404, 8.933], "bell"),
]

if __name__ == "__main__":
    print(f"基準実効幅 W0 = {W0:.2f} cents\n")
    print("## 楽器の部分音列（近似）と非整数倍音のズレ\n")
    print("| 楽器 | 部分音数 | ズレ加重平均 [cents] | T係数 |")
    print("|---|---:|---:|---:|")
    for key, (name, partials) in INSTRUMENTS.items():
        dev = inharmonicity(partials)
        print(f"| {name} | {len(partials)} | {dev:.1f} | {math.exp(-0.002 * dev):.3f} |")
    print("\n## 和音プリセット（標準楽器、鐘のみ鐘）\n")
    group = None
    for g, name, freqs, inst in EXAMPLES:
        if g != group:
            group = g
            print(f"\n### {g}\n")
            print("| 例 | 純正度P | 音色度T | 安定度 | 選択肢数U | R_raw | R_log |")
            print("|---|---:|---:|---:|---:|---:|---:|")
        p, t, stab, u, raw, r_log = metrics(freqs, inst)
        print(f"| {name} | {p} | {t} | {stab} | {u:.2f} | {raw:.2f} | {r_log:.2f} |")
    print("\n## 同じ和音を楽器で変えた例（長三和音 4:5:6）\n")
    print("| 楽器 | 音色度T | R_raw | R_log |")
    print("|---|---:|---:|---:|")
    for key, (name, _) in INSTRUMENTS.items():
        _, t, _, _, raw, r_log = metrics(from_ratios([4, 5, 6]), key)
        print(f"| {name} | {t} | {raw:.2f} | {r_log:.2f} |")
