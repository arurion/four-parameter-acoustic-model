#!/usr/bin/env python3
"""4パラメータ音響モデル v2 の参照実装。

旧モデルの不整合（順位逆転・手動フラグ・隠れた前提）を直した再設計版。
app.js と同一の定義・計算式を共有する。
定数はすべて暫定値であり、聴感実験による較正は未実施。
4軸は独立とは主張しない。相関は自然な傾向で、外れ方に個性が出る。

入力:
  - 音の並び（最低音を1とした周波数比、実際の配置のまま）
  - 最低音の絶対音高（標準条件 C4 = 261.63 Hz）
  - 各音の部分音（標準条件は第1〜第6倍音、強さは倍音番号の逆数）
  - 単一の非整数音は部分音リストをそのまま渡す（single=True）。
    特別なフラグで計算を切り替えるのではなく、部分音構成そのものが入力。

使い方: python3 calc_4params.py
"""
import math

F_BASE = 261.63  # 標準条件: 最低音の絶対音高 (Hz, C4)
PARTIALS = [(m, 1.0 / m) for m in range(1, 7)]  # 標準条件の部分音（第1〜第6倍音）


def purity(freqs, f_base=F_BASE, sigma=13.0, alpha=0.65, f_aud=22.0):
    """純正度 P (0-100)。自然倍音列の低い部分への収まり。

    仮想基音候補を連続探索し、各音について
    ガウス一致度（許容幅 sigma セント）× 倍音番号の重み n^-alpha を求め、
    幾何平均を取る。仮想基音が約 f_aud Hz を下回る候補は滑らかに減衰させる。
    戻り値: (P, 当てはめた倍音番号列, 仮想基音 Hz)
    """
    best, best_ns, best_f0 = 0.0, None, None
    x = math.log2(12.0 / f_base)
    while x < 0.02:
        g = 2.0 ** x
        log_sum, ns = 0.0, []
        for f in freqs:
            ratio = f / g
            n = max(1, round(ratio))
            ns.append(n)
            err = 1200.0 * math.log2(ratio / n)
            gauss = math.exp(-0.5 * (err / sigma) ** 2)
            log_sum += math.log(max(1e-8, gauss * n ** -alpha))
        geo = math.exp(log_sum / len(freqs))
        aud = 1.0 / (1.0 + (f_aud / (g * f_base)) ** 4)
        score = geo * aud ** 0.4
        if score > best:
            best, best_ns, best_f0 = score, ns, g * f_base
        x += 2.0 / 1200.0
    return 100.0 * best, best_ns, best_f0


def timbre(freqs):
    """音色度 T (0-100)。1つの音色への融合しやすさ。

    最低音（およびその直下の倍音列）との整合度 × 密集していないこと ×
    離れすぎていないこと（1300セント超の空白で減点）の掛け算。
    非整数音への手動ペナルティはない。整合度で自動的に下がる。
    """
    if len(freqs) == 1:
        return 100.0
    best_h = 0.0
    for div in (1, 2, 3, 4):
        f0 = freqs[0] / div
        matches = []
        for f in freqs:
            ratio = f / f0
            n = max(1, round(ratio))
            err = 1200.0 * math.log2(ratio / n)
            matches.append(math.exp(-0.5 * (err / 18.0) ** 2))
        best_h = max(best_h, sum(matches) / len(matches) * div ** -0.30)
    adj = [1200.0 * math.log2(freqs[i + 1] / freqs[i])
           for i in range(len(freqs) - 1)]
    non_crowd = sum(1.0 - math.exp(-(a / 380.0) ** 1.5) for a in adj) / len(adj)
    cohesion = math.exp(-max(0.0, (max(adj) - 1300.0) / 1400.0) ** 2)
    return 100.0 * best_h * (0.35 + 0.65 * non_crowd) * cohesion


def spectrum_scores(freqs, sigma=18.0, gamma=0.55):
    """ルート候補スペクトラム（0〜1200セント、5セント刻み）。

    ピッチクラス円環上で、倍音1,3,5,7が作る音名の型
    （基音・完全五度・長三度・調和七度、重み m^-gamma）を当てはめる。
    オクターブに依らないため、対称和音の候補競合が正確に出る。
    """
    harms = (1, 3, 5, 7)
    tmpl_c = [(1200.0 * math.log2(m)) % 1200.0 for m in harms]
    tmpl_w = [m ** -gamma for m in harms]
    pcs = []
    for p in sorted((1200.0 * math.log2(f)) % 1200.0 for f in freqs):
        if not pcs or all(min(abs(p - q), 1200.0 - abs(p - q)) > 5.0 for q in pcs):
            pcs.append(p)
    scores = []
    for i in range(240):
        c = i * 5.0
        total = 0.0
        for p in pcs:
            total += max(
                tmpl_w[k] * math.exp(-0.5 * (
                    min(abs(p - (c + tmpl_c[k]) % 1200.0),
                        1200.0 - abs(p - (c + tmpl_c[k]) % 1200.0)) / sigma) ** 2)
                for k in range(len(harms)))
        scores.append(total)
    return scores


def root_ambiguity(freqs, sigma=18.0, beta=9.0):
    """選択肢数 U と安定度、主要山数、拮抗度。

    スペクトラムのエントロピー実効幅を、理想的な単一ピークの幅で割る。
    安定度 = 100 * exp(-0.35 * (U - 1)) は U の表示用換算で、独立量ではない。
    主要山数は最大値の80%以上の山の数、拮抗度は第2位÷第1位。
    「拡散」と「競合」を区別するための補助診断量。
    """
    scores = spectrum_scores(freqs, sigma=sigma)
    max_s = max(scores)
    step = 5.0

    def eff_width(normalized):
        exps = [math.exp(beta * (v - 1.0)) for v in normalized]
        total = sum(exps)
        entropy = -sum((e / total) * math.log(e / total)
                       for e in exps if e / total > 1e-12)
        return step * math.exp(entropy)

    width = eff_width([s / max_s for s in scores])
    ref = eff_width([math.exp(-0.5 * (min(i * step, 1200.0 - i * step) / sigma) ** 2)
                     for i in range(240)])
    u = max(1.0, width / ref)
    stability = 100.0 * math.exp(-0.35 * (u - 1.0))

    peaks = []
    for i in range(240):
        if (scores[i] >= scores[i - 1] and scores[i] >= scores[(i + 1) % 240]
                and scores[i] >= 0.4 * max_s):
            peaks.append((scores[i], i * step))
    peaks.sort(reverse=True)
    merged = []
    for sv, c in peaks:
        if all(min(abs(c - mc), 1200.0 - abs(c - mc)) > 40.0 for _, mc in merged):
            merged.append((sv, c))
    n_peaks = sum(1 for sv, _ in merged if sv >= 0.8 * max_s)
    rivalry = merged[1][0] / merged[0][0] if len(merged) >= 2 else 0.0
    return dict(u=u, stability=stability, peaks=n_peaks, rivalry=rivalry)


def _pair_roughness(partials):
    total = 0.0
    for a in range(len(partials)):
        for b in range(a + 1, len(partials)):
            hz1, amp1 = partials[a]
            hz2, amp2 = partials[b]
            df = abs(hz2 - hz1)
            if df < 0.1:
                continue
            x = 0.24 / (0.021 * min(hz1, hz2) + 19.0) * df
            curve = max(0.0, 5.5318 * (math.exp(-3.5 * x) - math.exp(-5.75 * x)))
            total += math.sqrt(amp1 * amp2) * curve
    return total


def roughness(freqs, single=False, f_base=F_BASE):
    """濁り度。(R_raw, R_log) を返す。R_log = log2(1 + R_raw)。

    多音和音では全部分音ペアの粗さから各音単体の内部粗さを差し引き、
    重ねたことで増えた分だけを見る。単一の非整数音（single=True）では
    freqs をその音の部分音リストとして、自身の部分音同士の干渉を測る。
    """
    if single:
        partials = [(f_base * f, 1.0 / (1.0 + 0.5 * j))
                    for j, f in enumerate(freqs)]
        raw = _pair_roughness(partials)
    else:
        all_partials, self_raw = [], 0.0
        for f in freqs:
            note = [(f_base * f * m, amp) for m, amp in PARTIALS]
            all_partials.extend(note)
            self_raw += _pair_roughness(note)
        raw = max(0.0, _pair_roughness(all_partials) - self_raw)
    return raw, math.log2(1.0 + raw)


def metrics(freqs, single=False):
    p, ns, f0_hz = purity(freqs)
    root = root_ambiguity(freqs)
    raw, r_log = roughness(freqs, single=single)
    return dict(p=p, t=timbre(freqs), stability=root["stability"], u=root["u"],
                peaks=root["peaks"], rivalry=root["rivalry"],
                raw=raw, r_log=r_log, ns=ns, f0_hz=f0_hz)


def from_ratios(ratios):
    return [r / ratios[0] for r in ratios]


def from_cents(cents):
    return [2 ** (c / 1200) for c in cents]


# (グループ, 名前, 周波数比, single)  single=True は単一音の部分音リスト
EXAMPLES = [
    ("基本", "自然倍音 1:2:3:4", from_ratios([1, 2, 3, 4]), False),
    ("3-limit", "完全五度 2:3", from_ratios([2, 3]), False),
    ("3-limit", "完全四度 3:4", from_ratios([3, 4]), False),
    ("3-limit", "sus4 6:8:9", from_ratios([6, 8, 9]), False),
    ("3-limit", "sus2 8:9:12", from_ratios([8, 9, 12]), False),
    ("3-limit", "五度堆積 4:6:9", from_ratios([4, 6, 9]), False),
    ("3-limit", "四度堆積 9:12:16", from_ratios([9, 12, 16]), False),
    ("3-limit", "ピタゴラス長三和音 64:81:96", from_ratios([64, 81, 96]), False),
    ("3-limit", "ピタゴラス短三和音 54:64:81", from_ratios([54, 64, 81]), False),
    ("3-limit", "ピタゴラスm7 54:64:81:96", from_ratios([54, 64, 81, 96]), False),
    ("5-limit", "長三和音 4:5:6", from_ratios([4, 5, 6]), False),
    ("5-limit", "短三和音 10:12:15", from_ratios([10, 12, 15]), False),
    ("5-limit", "増三和音 16:20:25", from_ratios([16, 20, 25]), False),
    ("5-limit", "減三和音 45:54:64", from_ratios([45, 54, 64]), False),
    ("5-limit", "M7 8:10:12:15", from_ratios([8, 10, 12, 15]), False),
    ("5-limit", "m7 10:12:15:18", from_ratios([10, 12, 15, 18]), False),
    ("5-limit", "属七（9/5型）20:25:30:36", from_ratios([20, 25, 30, 36]), False),
    ("5-limit", "長6 12:15:18:20", from_ratios([12, 15, 18, 20]), False),
    ("5-limit", "短6 30:36:45:50", from_ratios([30, 36, 45, 50]), False),
    ("5-limit", "add9 8:9:10:12", from_ratios([8, 9, 10, 12]), False),
    ("5-limit", "M9 8:9:10:12:15", from_ratios([8, 9, 10, 12, 15]), False),
    ("5-limit", "m9 20:24:30:36:45", from_ratios([20, 24, 30, 36, 45]), False),
    ("5-limit", "半減七 45:54:64:81", from_ratios([45, 54, 64, 81]), False),
    ("7-limit", "調和7th 4:5:6:7", from_ratios([4, 5, 6, 7]), False),
    ("7-limit", "オープン 2:3:5:7", from_ratios([2, 3, 5, 7]), False),
    ("7-limit", "セプティマルマイナー 6:7:9", from_ratios([6, 7, 9]), False),
    ("7-limit", "セプティマルm7 12:14:18:21", from_ratios([12, 14, 18, 21]), False),
    ("7-limit", "サブメジャー 14:18:21", from_ratios([14, 18, 21]), False),
    ("7-limit", "セプティマルsus4 14:16:21", from_ratios([14, 16, 21]), False),
    ("7-limit", "属七・五度省略 4:5:7", from_ratios([4, 5, 7]), False),
    ("7-limit", "半減七 5:6:7:9", from_ratios([5, 6, 7, 9]), False),
    ("7-limit", "減七 30:35:42:50", from_ratios([30, 35, 42, 50]), False),
    ("7-limit", "調和9th 8:9:10:12:14", from_ratios([8, 9, 10, 12, 14]), False),
    ("11-limit", "11th倍音和音 8:9:10:11", from_ratios([8, 9, 10, 11]), False),
    ("11-limit", "長三和音+11th密集 8:10:11:12", from_ratios([8, 10, 11, 12]), False),
    ("11-limit", "中立三度 18:22:27", from_ratios([18, 22, 27]), False),
    ("11-limit", "中立三度m7 18:22:27:33", from_ratios([18, 22, 27, 33]), False),
    ("11-limit", "11/8増四度 8:11:12", from_ratios([8, 11, 12]), False),
    ("11-limit", "11/8+調和7th 8:11:14", from_ratios([8, 11, 14]), False),
    ("11-limit", "中立二度 10:11:15", from_ratios([10, 11, 15]), False),
    ("11-limit", "中立七度 6:9:11", from_ratios([6, 9, 11]), False),
    ("11-limit", "11-limit三和音 11:14:18", from_ratios([11, 14, 18]), False),
    ("11-limit", "セプティマル+11th 6:7:9:11", from_ratios([6, 7, 9, 11]), False),
    ("11-limit", "調和7th+11th 4:5:6:7:11", from_ratios([4, 5, 6, 7, 11]), False),
    ("11-limit", "オープン 2:3:5:7:11", from_ratios([2, 3, 5, 7, 11]), False),
    ("その他・比較", "m7(add4) 密集", from_cents([0, 315.6, 498.0, 702.0, 1017.6]), False),
    ("その他・比較", "m7(11) オープン", from_cents([0, 315.6, 702.0, 1017.6, 1698.0]), False),
    ("その他・比較", "aug (12平均律)", from_cents([0, 400, 800]), False),
    ("その他・比較", "dim7 (12平均律)", from_cents([0, 300, 600, 900]), False),
    ("その他・比較", "長三和音 (12平均律)", from_cents([0, 400, 700]), False),
    ("その他・比較", "半音クラスター (4音)", from_cents([0, 100, 200, 300]), False),
    ("その他・比較", "鐘の部分音 (ハム基準)", [1, 2, 2.366, 3.012, 4, 5.48, 6.72, 8.14, 10.86], True),
]

# 一般的な和音の安定表: (名前, 整数比)
# ルートポジションの密集配置、構成比は純正比（既存プリセットと同じ）。
# 標準条件（C4、第1〜第6倍音）で計算する。定数は暫定値で聴感較正は未実施。
COMMON_CHORDS = [
    ("長三和音 (maj)", [4, 5, 6]),
    ("短三和音 (min)", [10, 12, 15]),
    ("増三和音 (aug)", [16, 20, 25]),
    ("減三和音 (dim)", [45, 54, 64]),
    ("sus4", [6, 8, 9]),
    ("sus2", [8, 9, 12]),
    ("長6 (6)", [12, 15, 18, 20]),
    ("短6 (m6)", [30, 36, 45, 50]),
    ("属七 (7、9/5型)", [20, 25, 30, 36]),
    ("長七 (M7)", [8, 10, 12, 15]),
    ("短七 (m7)", [10, 12, 15, 18]),
    ("短長七 (mMaj7)", [40, 48, 60, 75]),
    ("半減七 (m7♭5)", [45, 54, 64, 81]),
    ("減七 (dim7)", [30, 35, 42, 50]),
    ("増七 (aug7)", [80, 100, 125, 144]),
    ("add9", [8, 9, 10, 12]),
    ("長9 (M9)", [8, 9, 10, 12, 15]),
    ("短9 (m9)", [20, 24, 30, 36, 45]),
    ("属9 (9)", [40, 45, 50, 60, 72]),
    ("6/9", [24, 27, 30, 36, 40]),
    ("完全五度（パワーコード）", [2, 3]),
]


# 代表例と破綻テスト: (名前, 周波数比, single)
# 旧モデルで順位逆転・張り付きが起きた例を隠さず並べる。
BENCH = [
    ("単音 1:1", [1.0], False),
    ("オクターブ 1:2", [1.0, 2.0], False),
    ("自然倍音 1:2:3:4", [1.0, 2.0, 3.0, 4.0], False),
    ("完全五度 2:3", from_ratios([2, 3]), False),
    ("オープン 2:3:5:7", from_ratios([2, 3, 5, 7]), False),
    ("長三和音 4:5:6（純正）", from_ratios([4, 5, 6]), False),
    ("長三和音（12平均律）", from_cents([0, 400, 700]), False),
    ("調和7th 4:5:6:7（純正）", from_ratios([4, 5, 6, 7]), False),
    ("セプティマルm 6:7:9", from_ratios([6, 7, 9]), False),
    ("sus4（純正）", from_ratios([6, 8, 9]), False),
    ("トライトーン（12平均律）", from_cents([0, 600]), False),
    ("add9 8:9:10:12", from_ratios([8, 9, 10, 12]), False),
    ("M7 8:10:12:15", from_ratios([8, 10, 12, 15]), False),
    ("短三和音 10:12:15（純正）", from_ratios([10, 12, 15]), False),
    ("短三和音（12平均律）", from_cents([0, 300, 700]), False),
    ("m7 10:12:15:18（5-limit）", from_ratios([10, 12, 15, 18]), False),
    ("m7 12:14:18:21（7-limit）", from_ratios([12, 14, 18, 21]), False),
    ("m7(add4) 密集（純正）", from_ratios([30, 36, 40, 45, 54]), False),
    ("m7(11) オープン（純正）", from_ratios([30, 36, 45, 54, 80]), False),
    ("aug 16:20:25（純正）", from_ratios([16, 20, 25]), False),
    ("aug（12平均律）", from_cents([0, 400, 800]), False),
    ("dim7（12平均律）", from_cents([0, 300, 600, 900]), False),
    ("半音クラスター（4音）", from_cents([0, 100, 200, 300]), False),
    ("ランダム非整数4音", [1.0, 1.137, 1.483, 1.719], False),
    ("鉄琴/棒 1:2.76:5.40:8.93", [1.0, 2.756, 5.404, 8.933], True),
    ("鐘（うなり成分あり）", [1.0, 2.0, 2.03, 2.4, 3.0, 4.0], True),
    ("極端跳躍+密集 1:10:11:12", [1.0, 10.0, 11.0, 12.0], False),
    ("空の4オクターブ 1:16", [1.0, 16.0], False),
]


def _row(name, m):
    return (f"| {name} | {m['p']:.1f} | {m['t']:.1f} | {m['stability']:.0f} | "
            f"{m['u']:.2f} | {m['peaks']} | {m['rivalry']:.2f} | {m['r_log']:.2f} |")


if __name__ == "__main__":
    print("標準条件: 最低音 C4 = 261.63 Hz、各音は第1〜第6倍音（強さは倍音番号の逆数）")
    print("定数は暫定値で、聴感較正は未実施。\n")
    print("## 代表例と破綻テスト\n")
    print("| 例 | P | T | 安定度 | U | 主要山数 | 拮抗度 | R_log |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|")
    for name, freqs, single in BENCH:
        print(_row(name, metrics(freqs, single=single)))

    print("\n## 和音プリセット\n")
    group = None
    for g, name, freqs, single in EXAMPLES:
        if g != group:
            group = g
            print(f"\n### {g}\n")
            print("| 例 | P | T | 安定度 | U | 主要山数 | 拮抗度 | R_log |")
            print("|---|---:|---:|---:|---:|---:|---:|---:|")
        print(_row(name, metrics(freqs, single=single)))

    print("\n## 一般的な和音の安定表（安定度の高い順）\n")
    print("| 順位 | 和音 | 構成比 | 安定度 | U | 主要山数 | 拮抗度 | P | T | R_log |")
    print("|---:|---|---|---:|---:|---:|---:|---:|---:|---:|")
    rows = [(name, ratios, metrics(from_ratios(ratios)))
            for name, ratios in COMMON_CHORDS]
    rows.sort(key=lambda r: (-r[2]["stability"], r[2]["u"], -r[2]["p"]))
    for rank, (name, ratios, m) in enumerate(rows, 1):
        ratio = ":".join(str(r) for r in ratios)
        print(f"| {rank} | {name} | {ratio} | {m['stability']:.0f} | {m['u']:.2f} | "
              f"{m['peaks']} | {m['rivalry']:.2f} | {m['p']:.1f} | {m['t']:.1f} | "
              f"{m['r_log']:.2f} |")
