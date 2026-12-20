#!/usr/bin/env python3
"""4パラメータ音響モデルの参照実装。

会話ログ最終版SVG (JavaScript) の計算式をそのまま Python へ移したものに、
楽器の音色と 11-limit までの和音プリセットを追加した版。
楽器は固定の振幅表ではなく、励振 → 共振 → 放射の物理モデル
（Gemini Helium の案を選別して取り込んだもの）から部分音を計算する。
定数はすべて暫定値であり、聴感実験による較正は未実施。
楽器パラメータは典型的な物理オーダーの近似であり、実測値ではない。
使い方: python3 calc_4params.py
"""
import math

F_BASE = 261.63  # 粗さ計算の基準周波数 (Hz)

# ---------------------------------------------------------------------------
# 楽器モデル（励振 → 共振 → 放射）
#
# 部分音の振幅を固定表で持たず、物理パラメータから計算する。
# 指標計算と試聴（app.js）は同じパラメータを共有し、試聴側だけが
# 時間発展（モードごとの減衰・立ち上がり・励振ノイズ）を持つ。
#
#   a_n = E(n, f_n) * R(f_n, f0) * H_rad(f_n)   （総パワー正規化）
#
# E = 励振スペクトル:
#   alpha      … 音源の傾斜 n^-alpha（のこぎり波状は1、撥弦は2寄り）
#   even       … 偶数倍音の抑制係数（円筒閉管のクラリネット）
#   beta       … 励振位置（弦長比）。節に当たる倍音が消える
#                |sin(pi*n*beta)|（打弦位置・撥弦位置）
#   inharmB    … 弦の剛性による非調和性 f_n = n*f0*sqrt(1 + B*n^2)
#   fcEx [Hz]  … 励振の低域通過（ハンマーフェルト・マレット・唇・
#                ジェットの接触／応答時間）。1/sqrt(1+(f/fcEx)^4)
#   modes      … 非整数の固有モード比（マリンバの棒・鐘）。この場合は
#                n の代わりに比で励振スペクトルを評価する
# R = 共振体伝達（絶対周波数 f [Hz] の関数）:
#   body       … 胴・管体・響板・共鳴管の2次共振器の並列和
#                [中心Hz, Q, ピーク利得, 音高追随フラグ]。
#                各項はピークで利得 g になるよう正規化した帯域通過応答
#                g*(u/Q)/sqrt((1-u^2)^2 + (u/Q)^2), u=f/fc。
#                追随=1 は共振が音高に追随するもの（マリンバの共鳴管）
# H_rad = 放射効率:
#   radHp [Hz] … 高域通過 1/sqrt(1+(radHp/f)^4)
#                （ベル・鐘は低音ほど放射されにくい）
# 時間特性（試聴用。指標は発音直後のスペクトルを使う）:
#   tau0 [s]   … 支持部・放射による基準減衰時定数。None なら持続音
#   lossEta    … 材料の内部損失係数。tau(f) = 1/(1/tau0 + pi*lossEta*f)
#   attack     … 励振の接触／自励発振の立ち上がり [s]
#   doubleDecay… 複弦・胴結合・モード二重化による二重減衰の配分
#   doubletCents / doubletBeatHz … 複弦デチューン／モード二重化のうなり
#   brassK     … トランペット発音時の高次倍音の過渡倍率
#   phase      … 撥弦は初期変位（余弦位相）、打弦・打撃は速度励振
#   noise      … 励振ノイズ（試聴のみ）。息・弓・リード・打撃の乱流／
#                摩擦を共振体フィルタ経由で加える。peakDb はトーンRMSに
#                対するピーク比。指標計算には入れない
#
# パラメータは典型的な物理オーダーの近似で、実測値ではない。
# 楽器間・音高間では総パワーを標準に揃えて正規化する（放射効率の差は
# 意図的に消し、スペクトルの形だけを比較する）。
# ---------------------------------------------------------------------------
INSTRUMENTS = {
    "standard": dict(name="標準（1–3倍音）", kind="reference",
        partials=[(1, 1), (2, 1 / 2), (3, 1 / 3)],
        tau0=None, attack=0.015, release=0.15, noise=None,
        source="参照用（物理楽器ではない）", filter_="なし"),
    "sine": dict(name="純音（サイン波）", kind="reference",
        partials=[(1, 1)],
        tau0=None, attack=0.015, release=0.15, noise=None,
        source="単一正弦波", filter_="なし"),
    "piano": dict(name="ピアノ", kind="harmonic",
        alpha=0.9, beta=0.125, inharmB=0.0004, even=1, max_n=14, fcEx=2800,
        body=[[220, 2.5, 0.6, 0], [1100, 2.0, 0.25, 0]], radHp=0,
        tau0=2.6, lossEta=0.0008, dur=5.0, attack=0.003,
        doubleDecay=0.5, doubletCents=1.8, phase="velocity",
        noise=dict(mode="attack", centerHz=900, q=0.8, peakDb=-16, decay=0.045),
        source="打弦。打弦位置1/8の櫛形特性、弦の剛性による非調和性、ハンマーフェルトの低域通過",
        filter_="響板共振。複弦結合による二重減衰"),
    "organ": dict(name="オルガン", kind="harmonic",
        alpha=1.15, beta=0, inharmB=0, even=1, max_n=12, fcEx=5500,
        body=[[480, 1.8, 0.2, 0]], radHp=0,
        tau0=None, lossEta=0, attack=0.035, release=0.18,
        noise=dict(mode="attack", centerHz=2400, q=4.0, peakDb=-14, decay=0.07),
        source="フルーパイプのジェット励振（プリンシパル管）",
        filter_="管体共振が倍音列を選択。発音過渡のチフは共振経由"),
    "strings": dict(name="弦楽器（弓）", kind="harmonic",
        alpha=1.0, beta=0, inharmB=0, even=1, max_n=16, fcEx=7500,
        body=[[275, 6.0, 0.8, 0], [540, 4.5, 0.6, 0], [2500, 2.5, 1.0, 0]],
        radHp=0, tau0=None, lossEta=0, attack=0.12, release=0.22,
        noise=dict(mode="sustain", centerHz=3500, q=0.7, peakDb=-20, decay=0),
        source="擦弦。駒にかかる力はのこぎり波状（1/n）",
        filter_="胴の空気・板共振と駒の丘（約2.5kHz）。弓摩擦ノイズは胴共振経由"),
    "flute": dict(name="フルート", kind="harmonic",
        alpha=1.85, beta=0, inharmB=0, even=1, max_n=8, fcEx=2600,
        body=[], radHp=0, tau0=None, lossEta=0, attack=0.05, release=0.15,
        noise=dict(mode="sustain", centerRatio=2.0, q=2.0, peakDb=-16, decay=0),
        source="エアジェット。基音が支配的で倍音は弱い",
        filter_="開管共振。息の乱流は気柱共振経由"),
    "clarinet": dict(name="クラリネット", kind="harmonic",
        alpha=1.0, beta=0, inharmB=0, even=0.06, max_n=13, fcEx=4800,
        body=[[1500, 3.0, 0.6, 0]], radHp=0,
        tau0=None, lossEta=0, attack=0.04, release=0.15,
        noise=dict(mode="sustain", centerHz=1500, q=1.0, peakDb=-24, decay=0),
        source="シングルリードの周期パルス",
        filter_="円筒閉管のため奇数倍音が支配的。約1.5kHzの共振域"),
    "trumpet": dict(name="トランペット", kind="harmonic",
        alpha=0.95, beta=0, inharmB=0, even=1, max_n=14, fcEx=3200,
        body=[[1350, 2.2, 0.45, 0]], radHp=750,
        tau0=None, lossEta=0, attack=0.025, release=0.15, brassK=0.45,
        noise=dict(mode="sustain", centerHz=2500, q=0.8, peakDb=-26, decay=0),
        source="唇の振動（バズ）。発音時に高次倍音が先に立つブラスiness",
        filter_="ベルの放射効率が低音で落ち、基音より2–5倍音が強い"),
    "guitar": dict(name="ギター（撥弦）", kind="harmonic",
        alpha=1.65, beta=0.18, inharmB=0.0001, even=1, max_n=12, fcEx=4500,
        body=[[98, 8.0, 0.7, 0], [195, 5.0, 0.75, 0], [430, 3.0, 0.4, 0]],
        radHp=0, tau0=1.4, lossEta=0.0012, dur=3.5, attack=0.003,
        doubleDecay=0.45, phase="displacement",
        noise=dict(mode="attack", centerHz=2500, q=0.8, peakDb=-18, decay=0.04),
        source="撥弦。三角波状の初期変位と撥弦位置の櫛形特性",
        filter_="胴の空気共振・表板共振。胴結合による二重減衰"),
    "marimba": dict(name="マリンバ", kind="modes",
        modes=[1, 3.92, 9.24], alpha=0.5, fcEx=2200,
        body=[[1, 12.0, 1.4, 1]], radHp=0,
        tau0=0.95, lossEta=0.0018, dur=2.5, attack=0.002,
        doubleDecay=0.35, phase="velocity",
        noise=dict(mode="attack", centerHz=800, q=1.0, peakDb=-16, decay=0.05),
        source="棒の固有モード（1 : 3.92 : 9.24 に調律）へのマレット打撃",
        filter_="基音に同調した共鳴管（高Q）が基音だけを増幅"),
    "bell": dict(name="鐘（非整数倍音）", kind="modes",
        modes=[0.5, 1, 1.183, 1.506, 2, 2.74, 3.36, 4.07, 5.43],
        alpha=0.9, fcEx=1800, body=[], radHp=320,
        tau0=4.8, lossEta=0.00025, dur=7.0, attack=0.002,
        doubleDecay=0.25, doubletBeatHz=0.9, phase="velocity",
        noise=dict(mode="attack", centerHz=2500, q=0.7, peakDb=-18, decay=0.06),
        source="鐘体の固有モード（ハム・プライム・ティアス・クイント・ノミナル…）",
        filter_="放射の高域通過。軸対称性の崩れによるモード二重化のうなり。ハムが最も長く残る"),
}

def _filter_gain(inst, f, f0):
    """共振体伝達 R(f) と励振・放射の周波数特性の積。"""
    h = 1.0
    for fc0, q, gain, track in inst.get("body", []):
        fc = fc0 * f0 if track else fc0
        u = f / fc
        h += gain * (u / q) / math.sqrt((1 - u * u) ** 2 + (u / q) ** 2)
    if inst.get("fcEx"):
        h /= math.sqrt(1 + (f / inst["fcEx"]) ** 4)
    if inst.get("radHp"):
        h /= math.sqrt(1 + (inst["radHp"] / f) ** 4)
    return h

_POWER_REF = sum(a * a for _, a in INSTRUMENTS["standard"]["partials"])

def instrument_partials(key, f0=F_BASE):
    """楽器 key を基音 f0 [Hz] で鳴らしたときの部分音列 [(周波数比, 振幅)]。

    総パワーは標準（1–3倍音）に揃えて正規化する。
    """
    inst = INSTRUMENTS[key]
    if inst["kind"] == "reference":
        raw = list(inst["partials"])
    elif inst["kind"] == "modes":
        raw = []
        for ratio in inst["modes"]:
            f = f0 * ratio
            amp = ratio ** -inst["alpha"] * _filter_gain(inst, f, f0)
            raw.append((ratio, amp))
    else:
        raw = []
        beta = inst.get("beta")
        b_ih = inst.get("inharmB", 0.0)
        for n in range(1, inst["max_n"] + 1):
            ratio = n * math.sqrt(1 + b_ih * n * n)
            f = f0 * ratio
            if f > 14000:
                break
            amp = n ** -inst["alpha"]
            if n % 2 == 0:
                amp *= inst.get("even", 1.0)
            if beta:
                amp *= abs(math.sin(math.pi * n * beta))
            amp *= _filter_gain(inst, f, f0)
            raw.append((ratio, amp))
    scale = math.sqrt(_POWER_REF / sum(a * a for _, a in raw))
    return [(r, a * scale) for r, a in raw]

def partial_tau(inst, f):
    """部分音（絶対周波数 f）の減衰時定数 [秒]。持続音は None。

    tau(f) = 1 / (1/tau0 + pi*lossEta*f)
    （支持部・放射の基準損失＋周波数比例の内部損失）
    """
    if inst.get("tau0") is None:
        return None
    return 1.0 / (1.0 / inst["tau0"] + math.pi * inst.get("lossEta", 0.0) * f)

def inharmonicity(partials):
    """部分音の整数倍音からのズレの振幅加重平均 [cents]。

    鐘のハム（プライムの1オクターブ下）のように基音の半分を
    仮想基音とする系列も許すため、0.5刻みの格子へのズレで測る。
    """
    total_amp = sum(amp for _, amp in partials)
    dev = 0.0
    for ratio, amp in partials:
        grid = max(1, round(ratio * 2)) / 2
        dev += amp * abs(1200 * math.log2(ratio / grid))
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
    raw *= math.exp(-0.002 * inharmonicity(instrument_partials(instrument)))
    return min(99, round(raw * 100))

def roughness(freqs, instrument="standard"):
    """濁り度。(R_raw, R_log) を返す。Sethares型粗さ曲線の全ペア加算。

    各構成音を楽器の部分音列へ展開し、異なる構成音の部分音同士の
    ペアについて加算する（同一構成音内のペアは除く）。
    """
    partials = []
    for j, f in enumerate(freqs):
        # フィルター共振は絶対周波数で決まるため、構成音ごとに部分音列を作る
        for ratio, amp in instrument_partials(instrument, F_BASE * f):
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
    # 鐘の部分音自体を構成音とするため、楽器は純音（二重展開を避ける）
    ("その他・比較", "鐘の部分音 (ハム基準)", [1, 2, 2.366, 3.012, 4, 5.48, 6.72, 8.14, 10.86], "sine"),
]

if __name__ == "__main__":
    print(f"基準実効幅 W0 = {W0:.2f} cents\n")
    print("## 楽器モデル（励振 → 共振 → 放射、基音261.63Hzでの部分音）\n")
    print("| 楽器 | 音源 | フィルター | 部分音数 | ズレ加重平均 [cents] | T係数 |")
    print("|---|---|---|---:|---:|---:|")
    for key, inst in INSTRUMENTS.items():
        partials = instrument_partials(key)
        dev = inharmonicity(partials)
        print(f"| {inst['name']} | {inst['source']} | {inst['filter_']} | "
              f"{len(partials)} | {dev:.1f} | {math.exp(-0.002 * dev):.3f} |")
    print("\n部分音の相対振幅（最大=1、基音261.63Hz）:\n")
    for key, inst in INSTRUMENTS.items():
        partials = instrument_partials(key)
        peak = max(a for _, a in partials)
        spec = " ".join(f"{r:.2f}:{a / peak:.2f}" for r, a in partials)
        print(f"- {inst['name']}: {spec}")
    print("\n## 和音プリセット（標準楽器、鐘の部分音のみ純音）\n")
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
    for key, inst in INSTRUMENTS.items():
        _, t, _, _, raw, r_log = metrics(from_ratios([4, 5, 6]), key)
        print(f"| {inst['name']} | {t} | {raw:.2f} | {r_log:.2f} |")
