"use strict";
const F_BASE = 261.63;

/* ---- 楽器モデル（励振 → 共振 → 放射） ----
   Python参照実装 calc_4params.py と同一の定義・計算式。
   指標計算（instrumentPartials）専用の物理モデル。試聴は実サンプルの
   サウンドフォント（FluidR3_GM）へ切り替えたため、指標の部分音列と
   試聴音の実スペクトルは一致しない近似である。

   注意:
   - パラメータは典型的な物理オーダーの近似であり、実測値ではない。
   - 聴感実験による較正は未実施である。

   部分音振幅 a_n = E(n, f_n) · R(f_n, f0) · H_rad(f_n)（総パワー正規化）
   E = 励振スペクトル: n^-alpha（音源傾斜）、偶数倍音抑制 even（閉管）、
       励振位置 beta の櫛形特性 |sin(pi·n·beta)|、低域通過 fcEx [Hz]。
       弦の剛性 inharmB で f_n = n·f0·sqrt(1 + B·n^2)。
       棒・鐘は固有モード比 modes を使用。
   R = 共振体伝達: 2次共振器の並列和。
       body = [[中心Hz, Q, ピーク利得, 音高追随フラグ], ...]。
       各項はピークで利得 g になるよう正規化:
       g·(u/Q)/sqrt((1-u^2)^2 + (u/Q)^2), u = f/fc。
   H_rad = 放射効率: radHp [Hz] の高域通過。主成分が完全に消えないよう
       下限 radFloor を持つ: max(radFloor, 1/sqrt(1+(radHp/f)^4))。
   減衰: tau(f) = 1 / (1/tau0 + pi·lossEta·f)。
       tau0=null は持続音（自励発振で損失が補われる）。
   noise = 励振ノイズ（試聴のみ）: 共振体フィルタ経由でピーク正規化済み。 */
const INSTRUMENTS = {
  standard: {name:"標準（1–3倍音）", kind:"reference", partials:[[1,1],[2,0.5],[3,1/3]], tau0:null, attack:0.015, release:0.15, noise:null, sourceDesc:"参照用（物理楽器ではない）", filterDesc:"なし"},
  sine: {name:"純音（サイン波）", kind:"reference", partials:[[1,1]], tau0:null, attack:0.015, release:0.15, noise:null, sourceDesc:"単一正弦波", filterDesc:"なし"},
  piano: {name:"ピアノ", kind:"harmonic", alpha:0.9, beta:0.125, inharmB:0.0004, even:1, max_n:14, fcEx:3000, body:[[220,2.5,0.6,0],[1100,2.0,0.25,0]], radHp:0, radFloor:0, tau0:3.2, lossEta:0.00045, dur:5.0, attack:0.003, doubleDecay:0.35, doubletCents:1.6, phase:"velocity", noise:{mode:"attack", centerHz:900, q:0.8, peakDb:-18, decay:0.045}, sourceDesc:"打弦。打弦位置1/8の櫛形特性、弦の剛性による非調和性、ハンマーフェルトの低域通過", filterDesc:"響板共振。複弦結合による二重減衰"},
  organ: {name:"オルガン", kind:"harmonic", alpha:1.15, beta:0, inharmB:0, even:1, max_n:12, fcEx:5500, body:[[480,1.8,0.2,0]], radHp:0, radFloor:0, tau0:null, lossEta:0, attack:0.025, release:0.18, noise:{mode:"attack", centerHz:2400, q:3.5, peakDb:-16, decay:0.065}, sourceDesc:"フルーパイプのジェット励振（プリンシパル管）", filterDesc:"管体共振が倍音列を選択。発音過渡のチフは共振経由"},
  strings: {name:"弦楽器（弓）", kind:"harmonic", alpha:1.0, beta:0, inharmB:0, even:1, max_n:16, fcEx:7500, body:[[275,5.0,0.75,0],[540,4.0,0.55,0],[2500,2.5,0.9,0]], radHp:0, radFloor:0, tau0:null, lossEta:0, attack:0.075, release:0.22, noise:{mode:"sustain", centerHz:3200, q:0.7, peakDb:-22, decay:0}, sourceDesc:"擦弦。駒にかかる力はのこぎり波状（1/n）", filterDesc:"胴の空気・板共振と駒の丘（約2.5kHz）。弓摩擦ノイズは胴共振経由"},
  flute: {name:"フルート", kind:"harmonic", alpha:1.75, beta:0, inharmB:0, even:1, max_n:8, fcEx:2800, body:[], radHp:0, radFloor:0, tau0:null, lossEta:0, attack:0.04, release:0.15, noise:{mode:"sustain", centerRatio:2.0, q:2.0, peakDb:-18, decay:0}, sourceDesc:"エアジェット。基音が支配的で倍音は弱い", filterDesc:"開管共振。息の乱流は気柱共振経由"},
  clarinet: {name:"クラリネット", kind:"harmonic", alpha:1.0, beta:0, inharmB:0, even:0.08, max_n:13, fcEx:4800, body:[[1500,3.0,0.55,0]], radHp:0, radFloor:0, tau0:null, lossEta:0, attack:0.03, release:0.15, noise:{mode:"sustain", centerHz:1500, q:1.0, peakDb:-24, decay:0}, sourceDesc:"シングルリードの周期パルス", filterDesc:"円筒閉管のため奇数倍音が支配的。約1.5kHzの共振域"},
  trumpet: {name:"トランペット", kind:"harmonic", alpha:0.95, beta:0, inharmB:0, even:1, max_n:14, fcEx:3400, body:[[1350,2.2,0.45,0]], radHp:620, radFloor:0.35, tau0:null, lossEta:0, attack:0.02, release:0.15, brassK:0.4, noise:{mode:"sustain", centerHz:2400, q:0.8, peakDb:-26, decay:0}, sourceDesc:"唇の振動（バズ）。発音時に高次倍音が先に立つブラスiness", filterDesc:"ベルの放射効率が低音で落ちるが下限を確保し、基音を保ちつつ2–5倍音を強調"},
  guitar: {name:"ギター（撥弦）", kind:"harmonic", alpha:1.55, beta:0.18, inharmB:0.0001, even:1, max_n:12, fcEx:4500, body:[[98,7.0,0.65,0],[195,4.5,0.7,0],[430,3.0,0.4,0]], radHp:0, radFloor:0, tau0:2.0, lossEta:0.0007, dur:4.0, attack:0.003, doubleDecay:0.35, phase:"displacement", noise:{mode:"attack", centerHz:2400, q:0.8, peakDb:-19, decay:0.04}, sourceDesc:"撥弦。三角波状の初期変位と撥弦位置の櫛形特性", filterDesc:"胴の空気共振・表板共振。胴結合による二重減衰"},
  marimba: {name:"マリンバ", kind:"modes", modes:[1,3.92,9.24], alpha:0.5, fcEx:2400, body:[[1,10.0,1.3,1]], radHp:0, radFloor:0, tau0:1.2, lossEta:0.0010, dur:2.8, attack:0.002, doubleDecay:0.25, phase:"velocity", noise:{mode:"attack", centerHz:800, q:1.0, peakDb:-18, decay:0.045}, sourceDesc:"棒の固有モード（1 : 3.92 : 9.24 に調律）へのマレット打撃", filterDesc:"基音に同調した共鳴管（高Q）が基音だけを増幅"},
  bell: {name:"鐘（非整数倍音）", kind:"modes", modes:[0.5,1,1.183,1.506,2,2.74,3.36,4.07,5.43], alpha:0.9, fcEx:2000, body:[], radHp:280, radFloor:0.38, tau0:5.5, lossEta:0.00018, dur:7.5, attack:0.002, doubleDecay:0.2, doubletBeatHz:0.8, phase:"velocity", noise:{mode:"attack", centerHz:2400, q:0.7, peakDb:-20, decay:0.055}, sourceDesc:"鐘体の固有モード（ハム・プライム・ティアス・クイント・ノミナル…）", filterDesc:"放射の高域通過（下限付き）。軸対称性の崩れによるモード二重化のうなり"},
};

const POWER_REF = INSTRUMENTS.standard.partials.reduce((s,[,a])=>s+a*a, 0);

function filterGain(inst, f, f0){
  let h = 1;
  for(const [fc0, q, gain, track] of inst.body || []){
    const fc = track ? fc0 * f0 : fc0;
    if(fc <= 0 || q <= 0) continue;
    const u = f / fc;
    h += gain * (u / q) / Math.sqrt(Math.pow(1 - u * u, 2) + Math.pow(u / q, 2));
  }
  if(inst.fcEx) h /= Math.sqrt(1 + Math.pow(f / inst.fcEx, 4));
  if(inst.radHp){
    const hp = 1 / Math.sqrt(1 + Math.pow(inst.radHp / Math.max(1e-6, f), 4));
    const floor = inst.radFloor || 0;
    h *= Math.max(floor, hp);
  }
  return h;
}

function instrumentPartials(key, f0 = F_BASE){
  const inst = INSTRUMENTS[key];
  let raw;
  if(inst.kind === "reference"){
    raw = inst.partials.map(([r,a]) => [r, a]);
  }else if(inst.kind === "modes"){
    raw = inst.modes.map(ratio =>
      [ratio, Math.pow(ratio, -inst.alpha) * filterGain(inst, f0 * ratio, f0)]);
  }else{
    raw = [];
    for(let n = 1; n <= inst.max_n; n++){
      const ratio = n * Math.sqrt(1 + (inst.inharmB || 0) * n * n);
      const f = f0 * ratio;
      if(f > 14000) break;
      let amp = Math.pow(n, -inst.alpha);
      if(n % 2 === 0) amp *= (inst.even ?? 1);
      if(inst.beta) amp *= Math.abs(Math.sin(Math.PI * n * inst.beta));
      amp *= filterGain(inst, f, f0);
      raw.push([ratio, amp]);
    }
  }
  const pwr = raw.reduce((s,[,a])=>s+a*a, 0);
  const scale = pwr > 0 ? Math.sqrt(POWER_REF / pwr) : 1;
  return raw.map(([r,a]) => [r, a * scale]);
}

function partialTau(inst, f){
  if(inst.tau0 == null) return null;
  return 1 / (1 / inst.tau0 + Math.PI * (inst.lossEta || 0) * f);
}

function inharmonicity(partials){
  const totalAmp = partials.reduce((s,[,a])=>s+a, 0);
  if(totalAmp <= 0) return 0;
  let dev = 0;
  for(const [ratio, amp] of partials){
    const grid = Math.max(1, Math.round(ratio * 2)) / 2;
    dev += amp * Math.abs(1200 * Math.log2(ratio / grid));
  }
  return dev / totalAmp;
}

/* ---- Python参照実装 calc_4params.py と同一の計算式 ---- */
function purity(freqs){
  const k = freqs.length; let best = 0;
  for(let n1 = 1; n1 <= 600; n1++){
    let errSq = 0, prod = 1;
    for(const f of freqs){
      const val = n1 * f, nj = Math.round(val);
      const cents = 1200 * Math.log2(val / nj);
      errSq += cents * cents; prod *= nj;
    }
    const rms = Math.sqrt(errSq / k), nMean = Math.pow(prod, 1 / k);
    const h = 1 / (1 + 0.15 * Math.pow(Math.max(0, nMean - 1), 0.65));
    const m = Math.exp(-rms * rms / (2 * 8 * 8));
    best = Math.max(best, h * m);
  }
  return Math.round(best * 100);
}

function timbre(freqs, instrument){
  const span = Math.log2(freqs[freqs.length-1] / freqs[0]);
  const s = 1 - Math.exp(-0.7 * span * span);
  const jump = Math.min(1, Math.log2(freqs[1] / freqs[0]));
  let raw = 0.65 * s + 0.35 * jump;
  raw *= Math.exp(-0.002 * inharmonicity(instrumentPartials(instrument)));
  return Math.min(99, Math.round(raw * 100));
}

function roughness(freqs, instrument){
  const partials = [];
  freqs.forEach((f, j) => {
    for(const [ratio, amp] of instrumentPartials(instrument, F_BASE * f))
      partials.push([j, F_BASE * f * ratio, amp]);
  });
  let total = 0;
  for(let a = 0; a < partials.length; a++) for(let b = a+1; b < partials.length; b++){
    const [s1,hz1,amp1] = partials[a], [s2,hz2,amp2] = partials[b];
    if(s1 === s2) continue;
    const fMin = Math.min(hz1,hz2), df = Math.abs(hz2-hz1);
    if(df < 0.1) continue;
    const x = 0.24 / (0.021 * fMin + 19) * df;
    const curve = Math.max(0, 5.531 * (Math.exp(-3.5*x) - Math.exp(-5.75*x)));
    total += Math.sqrt(amp1*amp2) * curve;
  }
  return [total, Math.log2(1 + total)];
}

function spectrumScores(freqs, step=5, sigma=16){
  const scores = [];
  for(let i = 0; i < 1200/step; i++){
    const c = i*step; let best = 0;
    for(let octave = 0; octave < 5; octave++){
      const f0 = Math.pow(2, c/1200 - octave);
      if(f0 > 1.03) continue;
      let total = 0;
      for(const f of freqs){
        const ratio = f / f0, nj = Math.round(ratio);
        if(nj < 1 || nj > 16) continue;
        const err = 1200 * Math.log2(ratio / nj);
        total += Math.exp(-err*err/(2*sigma*sigma)) / Math.pow(nj, 0.25);
      }
      best = Math.max(best, total);
    }
    scores.push(best);
  }
  return scores;
}

function spectrumWidth(freqs, step=5){
  const scores = spectrumScores(freqs, step);
  const maxS = Math.max(...scores);
  const exps = scores.map(s => Math.exp(14 * (s/maxS - 1)));
  const total = exps.reduce((a,b)=>a+b,0);
  let entropy = 0;
  for(const e of exps){ const p = e/total; if(p > 1e-12) entropy -= p * Math.log(p); }
  return step * Math.exp(entropy);
}

const W0 = spectrumWidth([1,2,3,4]);

function metrics(freqs, instrument){
  const width = spectrumWidth(freqs);
  const u = Math.max(1, width / W0);
  const stability = Math.round(Math.exp(-0.32 * (u - 1)) * 100);
  const [raw, rLog] = roughness(freqs, instrument);
  return {p:purity(freqs), t:timbre(freqs,instrument), stability, u, raw, rLog};
}

const fromRatios = r => r.map(x => x / r[0]);
const fromCents  = c => c.map(x => Math.pow(2, x/1200));
const toCents    = f => f.map(x => Math.round(1200*Math.log2(x/f[0])*10)/10);

/* ---- 和音プリセット（11-limitまで）: [グループ, 名前, 周波数比, 推奨楽器] ---- */
const EXAMPLES = [
  ["基本", "自然倍音 1:2:3:4", fromRatios([1,2,3,4]), "standard"],
  ["3-limit", "完全五度 2:3", fromRatios([2,3]), "standard"],
  ["3-limit", "完全四度 3:4", fromRatios([3,4]), "standard"],
  ["3-limit", "sus4 6:8:9", fromRatios([6,8,9]), "standard"],
  ["3-limit", "sus2 8:9:12", fromRatios([8,9,12]), "standard"],
  ["3-limit", "五度堆積 4:6:9", fromRatios([4,6,9]), "standard"],
  ["3-limit", "四度堆積 9:12:16", fromRatios([9,12,16]), "standard"],
  ["3-limit", "ピタゴラス長三和音 64:81:96", fromRatios([64,81,96]), "standard"],
  ["3-limit", "ピタゴラス短三和音 54:64:81", fromRatios([54,64,81]), "standard"],
  ["3-limit", "ピタゴラスm7 54:64:81:96", fromRatios([54,64,81,96]), "standard"],
  ["5-limit", "長三和音 4:5:6", fromRatios([4,5,6]), "standard"],
  ["5-limit", "短三和音 10:12:15", fromRatios([10,12,15]), "standard"],
  ["5-limit", "増三和音 16:20:25", fromRatios([16,20,25]), "standard"],
  ["5-limit", "減三和音 45:54:64", fromRatios([45,54,64]), "standard"],
  ["5-limit", "M7 8:10:12:15", fromRatios([8,10,12,15]), "standard"],
  ["5-limit", "m7 10:12:15:18", fromRatios([10,12,15,18]), "standard"],
  ["5-limit", "属七（9/5型）20:25:30:36", fromRatios([20,25,30,36]), "standard"],
  ["5-limit", "長6 12:15:18:20", fromRatios([12,15,18,20]), "standard"],
  ["5-limit", "短6 30:36:45:50", fromRatios([30,36,45,50]), "standard"],
  ["5-limit", "add9 8:9:10:12", fromRatios([8,9,10,12]), "standard"],
  ["5-limit", "M9 8:9:10:12:15", fromRatios([8,9,10,12,15]), "standard"],
  ["5-limit", "m9 20:24:30:36:45", fromRatios([20,24,30,36,45]), "standard"],
  ["5-limit", "半減七 45:54:64:81", fromRatios([45,54,64,81]), "standard"],
  ["7-limit", "調和7th 4:5:6:7", fromRatios([4,5,6,7]), "standard"],
  ["7-limit", "オープン 2:3:5:7", fromRatios([2,3,5,7]), "standard"],
  ["7-limit", "セプティマルマイナー 6:7:9", fromRatios([6,7,9]), "standard"],
  ["7-limit", "セプティマルm7 12:14:18:21", fromRatios([12,14,18,21]), "standard"],
  ["7-limit", "サブメジャー 14:18:21", fromRatios([14,18,21]), "standard"],
  ["7-limit", "セプティマルsus4 14:16:21", fromRatios([14,16,21]), "standard"],
  ["7-limit", "属七・五度省略 4:5:7", fromRatios([4,5,7]), "standard"],
  ["7-limit", "半減七 5:6:7:9", fromRatios([5,6,7,9]), "standard"],
  ["7-limit", "減七 30:35:42:50", fromRatios([30,35,42,50]), "standard"],
  ["7-limit", "調和9th 8:9:10:12:14", fromRatios([8,9,10,12,14]), "standard"],
  ["11-limit", "11th倍音和音 8:9:10:11", fromRatios([8,9,10,11]), "standard"],
  ["11-limit", "長三和音+11th密集 8:10:11:12", fromRatios([8,10,11,12]), "standard"],
  ["11-limit", "中立三度 18:22:27", fromRatios([18,22,27]), "standard"],
  ["11-limit", "中立三度m7 18:22:27:33", fromRatios([18,22,27,33]), "standard"],
  ["11-limit", "11/8増四度 8:11:12", fromRatios([8,11,12]), "standard"],
  ["11-limit", "11/8+調和7th 8:11:14", fromRatios([8,11,14]), "standard"],
  ["11-limit", "中立二度 10:11:15", fromRatios([10,11,15]), "standard"],
  ["11-limit", "中立七度 6:9:11", fromRatios([6,9,11]), "standard"],
  ["11-limit", "11-limit三和音 11:14:18", fromRatios([11,14,18]), "standard"],
  ["11-limit", "セプティマル+11th 6:7:9:11", fromRatios([6,7,9,11]), "standard"],
  ["11-limit", "調和7th+11th 4:5:6:7:11", fromRatios([4,5,6,7,11]), "standard"],
  ["11-limit", "オープン 2:3:5:7:11", fromRatios([2,3,5,7,11]), "standard"],
  ["その他・比較", "m7(add4) 密集", fromCents([0,315.6,498,702,1017.6]), "standard"],
  ["その他・比較", "m7(11) オープン", fromCents([0,315.6,702,1017.6,1698]), "standard"],
  ["その他・比較", "aug (12平均律)", fromCents([0,400,800]), "standard"],
  ["その他・比較", "dim7 (12平均律)", fromCents([0,300,600,900]), "standard"],
  ["その他・比較", "長三和音 (12平均律)", fromCents([0,400,700]), "standard"],
  ["その他・比較", "半音クラスター (4音)", fromCents([0,100,200,300]), "standard"],
  ["その他・比較", "鐘の部分音 (ハム基準)", [1,2,2.366,3.012,4,5.48,6.72,8.14,10.86], "sine"],
];

/* ---- 一般的な和音の安定表: [名前, 整数比] ----
   ルートポジションの密集配置、構成比は純正比（既存プリセットと同じ）。
   安定度・選択肢数U・純正度Pは楽器に依存せず、音色度Tと濁り度Rだけが
   選択中の楽器に追随する。定数は暫定値で聴感較正は未実施。 */
const COMMON_CHORDS = [
  ["長三和音 (maj)", [4,5,6]],
  ["短三和音 (min)", [10,12,15]],
  ["増三和音 (aug)", [16,20,25]],
  ["減三和音 (dim)", [45,54,64]],
  ["sus4", [6,8,9]],
  ["sus2", [8,9,12]],
  ["長6 (6)", [12,15,18,20]],
  ["短6 (m6)", [30,36,45,50]],
  ["属七 (7、9/5型)", [20,25,30,36]],
  ["長七 (M7)", [8,10,12,15]],
  ["短七 (m7)", [10,12,15,18]],
  ["短長七 (mMaj7)", [40,48,60,75]],
  ["半減七 (m7♭5)", [45,54,64,81]],
  ["減七 (dim7)", [30,35,42,50]],
  ["増七 (aug7)", [80,100,125,144]],
  ["add9", [8,9,10,12]],
  ["長9 (M9)", [8,9,10,12,15]],
  ["短9 (m9)", [20,24,30,36,45]],
  ["属9 (9)", [40,45,50,60,72]],
  ["6/9", [24,27,30,36,40]],
  ["完全五度（パワーコード）", [2,3]],
];

/* Node での検証用（ブラウザでは使わない） */
if(typeof module !== "undefined" && module.exports){
  module.exports = {INSTRUMENTS, EXAMPLES, COMMON_CHORDS, metrics, fromRatios, inharmonicity, instrumentPartials, partialTau};
}

/* ---- 色: 色相=安定度(0赤/35橙/58シアン/80青/100紫)、彩度=R_logで脱彩度 ---- */
function pointColor(stability, rLog){
  const stops = [[0,[220,38,38]],[35,[234,88,12]],[58,[8,145,178]],[80,[37,99,235]],[100,[147,51,234]]];
  let rgb = stops[stops.length-1][1];
  for(let i=0;i<stops.length-1;i++){
    const [a,ca]=stops[i], [b,cb]=stops[i+1];
    if(stability>=a && stability<=b){
      const t=(stability-a)/(b-a);
      rgb = ca.map((v,j)=>Math.round(v+(cb[j]-v)*t)); break;
    }
  }
  const desat = Math.min(0.90, 0.25*rLog);
  const gray = Math.round(rgb.reduce((x,y)=>x+y,0)/3);
  rgb = rgb.map(v=>Math.round(v+(gray-v)*desat));
  return `rgb(${rgb.join(",")})`;
}

if(typeof document !== "undefined"){
const $ = id => document.getElementById(id);
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
let current = null;
let presetMetrics = [];

function drawMap(cur){
  const cv = $("map"), ctx = cv.getContext("2d");
  const W=cv.width,H=cv.height,pad=44;
  ctx.clearRect(0,0,W,H);
  const ink = dark() ? "#cbd5e1" : "#334155";
  const X = p => pad + (W-pad-16)*p/100, Y = t => H-pad - (H-pad-16)*t/100;
  ctx.strokeStyle = ink; ctx.globalAlpha=.35;
  ctx.strokeRect(pad,16,W-pad-16,H-pad-16);
  ctx.beginPath();
  ctx.moveTo(X(50),16); ctx.lineTo(X(50),H-pad);
  ctx.moveTo(pad,Y(50)); ctx.lineTo(W-16,Y(50)); ctx.stroke();
  ctx.globalAlpha=1; ctx.fillStyle=ink; ctx.font="12px system-ui";
  ctx.fillText("純正度 P →", W/2-30, H-14);
  ctx.save(); ctx.translate(14,H/2+30); ctx.rotate(-Math.PI/2);
  ctx.fillText("音色度 T →",0,0); ctx.restore();
  EXAMPLES.forEach(([,name],i)=>{
    const m=presetMetrics[i];
    if(!m) return;
    ctx.beginPath(); ctx.arc(X(m.p),Y(m.t),4,0,7);
    ctx.fillStyle=pointColor(m.stability,m.rLog); ctx.fill();
  });
  ctx.beginPath(); ctx.arc(X(cur.p),Y(cur.t),11,0,7);
  ctx.fillStyle=pointColor(cur.stability,cur.rLog); ctx.fill();
  ctx.lineWidth=2.5; ctx.strokeStyle=dark()?"#fff":"#0f172a"; ctx.stroke();
  const label = EXAMPLES[$("preset").value]?.[1] || "";
  ctx.fillStyle=ink; ctx.font="11px system-ui";
  ctx.fillText(label, Math.min(X(cur.p)+14, W-150), Y(cur.t)-10);
}

function drawSpec(freqs){
  const cv=$("spec"), ctx=cv.getContext("2d");
  const W=cv.width,H=cv.height,pad=36;
  ctx.clearRect(0,0,W,H);
  const ink = dark() ? "#cbd5e1" : "#334155";
  const scores=spectrumScores(freqs), maxS=Math.max(...scores);
  ctx.strokeStyle=ink; ctx.globalAlpha=.35;
  ctx.strokeRect(pad,12,W-pad-12,H-pad-12); ctx.globalAlpha=1;
  ctx.beginPath();
  scores.forEach((s,i)=>{
    const x=pad+(W-pad-12)*i/(scores.length-1);
    const y=H-pad-(H-pad-12)*(s/maxS);
    i?ctx.lineTo(x,y):ctx.moveTo(x,y);
  });
  ctx.lineWidth=2; ctx.strokeStyle="#2563eb"; ctx.stroke();
  ctx.lineTo(W-12,H-pad); ctx.lineTo(pad,H-pad); ctx.closePath();
  ctx.fillStyle="rgba(37,99,235,.18)"; ctx.fill();
  ctx.fillStyle=ink; ctx.font="11px system-ui";
  [0,300,600,900,1200].forEach(c=>{
    ctx.fillText(c+"¢", pad+(W-pad-12)*c/1200-10, H-14);
  });
}

function drawBars(m){
  const rows=[
    ["純正度 P", m.p, m.p, "#0d9488"],
    ["音色度 T", m.t, m.t, "#7c3aed"],
    ["安定度", m.stability, m.stability, pointColor(m.stability,0)],
    ["選択肢数 U", Math.min(100,(m.u-1)*20), m.u.toFixed(2), "#ea580c"],
    ["濁り度 R_log", Math.min(100,m.rLog*25), m.rLog.toFixed(2), "#64748b"],
    ["R_raw（上限なし）", Math.min(100,m.raw*12), m.raw.toFixed(2), "#94a3b8"],
  ];
  $("bars").innerHTML = rows.map(([n,w,v,c])=>
    `<div class="bar"><span>${n}</span><div class="track">`+
    `<div class="fill" style="width:${w}%;background:${c}"></div></div>`+
    `<span class="val">${v}</span></div>`).join("");
}

function refreshPresetMetrics(){
  const inst = $("instrument").value;
  presetMetrics = EXAMPLES.map(([, , f]) => metrics(f, inst));
}

/* 一般的な和音の安定表。安定度の高い順（同点は選択肢数Uの小さい順、
   さらに純正度Pの高い順）。音色度Tと濁り度Rは選択中の楽器に追随する。
   行をクリックするとその和音を入力へ読み込む。 */
function renderStabilityTable(){
  const inst = $("instrument").value;
  const rows = COMMON_CHORDS.map(([name, ratios], i) => ({
    i, name, ratios, m: metrics(fromRatios(ratios), inst),
  })).sort((a,b) =>
    b.m.stability - a.m.stability || a.m.u - b.m.u || b.m.p - a.m.p);
  $("stability-body").innerHTML = rows.map(({i, name, ratios, m}, rank) =>
    `<tr data-index="${i}" title="クリックで入力へ読み込む">`+
    `<td class="num">${rank+1}</td><td>${name}</td>`+
    `<td class="num">${ratios.join(":")}</td>`+
    `<td class="num"><span class="dot" style="background:${pointColor(m.stability,m.rLog)}"></span>${m.stability}</td>`+
    `<td class="num">${m.u.toFixed(2)}</td>`+
    `<td class="num">${m.p}</td><td class="num">${m.t}</td>`+
    `<td class="num">${m.rLog.toFixed(2)}</td></tr>`).join("");
  $("stability-inst").textContent = INSTRUMENTS[inst].name;
}

function update(){
  const err=$("err"); err.textContent="";
  let cents;
  try{
    cents = $("cents").value.split(/[,\s]+/).filter(s=>s!=="").map(Number);
    if(cents.length<2 || cents.some(isNaN)) throw 0;
  }catch(e){ err.textContent="セント列は2つ以上の数値をカンマ区切りで入れてください。"; return; }
  cents.sort((a,b)=>a-b);
  const freqs = fromCents(cents.map(c=>c-cents[0]));
  const instrument = $("instrument").value;
  const m = metrics(freqs, instrument);
  current = {freqs, m, instrument};
  drawBars(m); drawMap(m); drawSpec(freqs);
}

const sel=$("preset");
let groupEl=null, groupName=null;
EXAMPLES.forEach(([group,name],i)=>{
  if(group !== groupName){
    groupName = group;
    groupEl = document.createElement("optgroup");
    groupEl.label = group;
    sel.appendChild(groupEl);
  }
  const o=document.createElement("option"); o.value=i; o.textContent=name;
  groupEl.appendChild(o);
});

const instSel=$("instrument");
for(const [key,inst] of Object.entries(INSTRUMENTS)){
  const o=document.createElement("option"); o.value=key; o.textContent=inst.name;
  instSel.appendChild(o);
}

sel.onchange=()=>{
  /* プリセットは音の並びだけを変える。楽器はユーザーの選択を保つ
     （以前は推奨楽器へ強制的に戻り、サウンドフォント楽器を選んでも
     プリセット選択で標準・純音へ戻ってしまっていた）。 */
  const [, ,f]=EXAMPLES[sel.value];
  $("cents").value=toCents(f).join(", ");
  $("ratios").value="";
  update();
};
$("cents").oninput=update;
instSel.onchange=()=>{ refreshPresetMetrics(); renderStabilityTable(); update(); };
$("stability-body").addEventListener("click", e=>{
  const tr = e.target.closest("tr[data-index]");
  if(!tr) return;
  const [, ratios] = COMMON_CHORDS[Number(tr.dataset.index)];
  $("cents").value = toCents(fromRatios(ratios)).join(", ");
  $("ratios").value = ratios.join(",");
  sel.selectedIndex = -1;
  update();
});
$("ratios").oninput=()=>{
  const r=$("ratios").value.split(/[,\s:]+/).filter(s=>s!=="").map(Number);
  if(r.length>=2 && r.every(x=>x>0)){
    $("cents").value=toCents(fromRatios(r)).join(", "); update();
  }
};

/* ---- 試聴エンジン（サウンドフォント、指標計算には影響しない） ----
   物理モデル合成の試聴は「音が不自然」という評価を受けて廃止し、
   FluidR3_GM サウンドフォントの実サンプルへ切り替えた。
   - 音源: FluidR3_GM（Frank Wen、原典MIT）を楽器ごとに音高別MP3へ
     レンダリングした gleitz/midi-js-soundfonts 配布（CC BY 3.0）。
     https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/
   - 選択した楽器のファイル（約1.7–3.0MB、88音）だけを初回に読み込み、
     ブラウザキャッシュに任せる。必要な音だけデコードする。
   - 純正比・微分音は最寄りの半音サンプルを playbackRate で
     正確な周波数へ寄せて鳴らす（最大で半音の半分のピッチシフト）。
   - 標準（1–3倍音）と純音は参照用のため従来どおり正弦合成。
   - 4パラメータ指標は従来の物理モデル部分音列のまま（§5.1）。
     試聴サンプルの実スペクトルとは一致しない近似である。 */
const SF_BASE = "https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/";
const SF_PROGRAMS = {
  piano: "acoustic_grand_piano",      /* GM 0  Acoustic Grand Piano */
  organ: "reed_organ",                /* GM 20 Reed Organ（Church Organは包絡のうなりが大きいため差し替え） */
  strings: "viola",                   /* GM 41 Viola（合奏弦は群のうなりが大きいため単独弦へ差し替え） */
  flute: "flute",                     /* GM 73 Flute */
  clarinet: "clarinet",               /* GM 71 Clarinet */
  trumpet: "trumpet",                 /* GM 56 Trumpet */
  guitar: "acoustic_guitar_nylon",    /* GM 24 Acoustic Guitar (nylon) */
  marimba: "marimba",                 /* GM 12 Marimba */
  bell: "tubular_bells",              /* GM 14 Tubular Bells */
};
const SF_NOTE_NAMES = ["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];
let audio=null, master=null, activeVoices=[], playToken=0;
const sfLoads = new Map();      /* program -> Promise<{noteName: dataURI}> */
const sfBuffers = new Map();    /* program|note -> Promise<AudioBuffer> */
const sfStats = new WeakMap();  /* AudioBuffer -> {peak, stat} */

function loadSoundfont(program){
  if(sfLoads.has(program)) return sfLoads.get(program);
  const p = new Promise((resolve, reject)=>{
    const done = () => {
      const data = window.MIDI && MIDI.Soundfont && MIDI.Soundfont[program];
      if(data) resolve(data);
      else reject(new Error("soundfont data missing: " + program));
    };
    if(window.MIDI && MIDI.Soundfont && MIDI.Soundfont[program]){ done(); return; }
    const s = document.createElement("script");
    s.src = SF_BASE + program + "-mp3.js";
    s.onload = done;
    s.onerror = ()=>{ sfLoads.delete(program); reject(new Error("soundfont load failed: " + program)); };
    document.head.appendChild(s);
  });
  sfLoads.set(program, p);
  return p;
}

function decodeNote(program, noteName, dataUri){
  const key = program + "|" + noteName;
  if(sfBuffers.has(key)) return sfBuffers.get(key);
  const p = (async ()=>{
    const b64 = dataUri.slice(dataUri.indexOf(",") + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
    return await audio.decodeAudioData(bytes.buffer);
  })();
  sfBuffers.set(key, p);
  return p;
}

function bufferStats(buffer){
  let st = sfStats.get(buffer);
  if(st) return st;
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  let peak = 0;
  for(let i=0;i<ch.length;i++) peak = Math.max(peak, Math.abs(ch[i]));
  const winRms = (a,b)=>{
    const s0 = Math.floor(sr*a), s1 = Math.min(ch.length, Math.floor(sr*b));
    if(s1 <= s0) return 0;
    let sum = 0;
    for(let i=s0;i<s1;i++) sum += ch[i] * ch[i];
    return Math.sqrt(sum / (s1 - s0));
  };
  /* 減衰音は冒頭、持続音は定常部で測り、大きい方を基準にする。
     冒頭1秒平均だけだと減衰音が過小評価され、音量が楽器で大きくばらついた。 */
  const stat = Math.max(winRms(0, 0.35), winRms(0.5, 1.5), 1e-4);
  st = {peak, stat};
  sfStats.set(buffer, st);
  return st;
}

function stopActiveVoices(now){
  for(const v of activeVoices){
    try{
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.012);
      for(const n of v.nodes){ try{ n.stop(now + 0.06); }catch(e){} }
    }catch(e){}
  }
  activeVoices = [];
}

function ensureAudio(){
  audio = audio || new (window.AudioContext||window.webkitAudioContext)();
  if(audio.state === "suspended") audio.resume();
  if(!master){
    /* コンプレッサは使わない。DynamicsCompressorのメイクアップゲインと
       リリースのポンピングが、音量の揺らぎと楽器間の音量差の原因になる。
       ピークは音ごとのゲイン設計（最悪ピーク和の上限）で抑える。 */
    master = audio.createGain();
    master.gain.value = 0.9;
    master.connect(audio.destination);
  }
}

/* 標準・純音（参照用）だけ従来の正弦合成で鳴らす */
function playReference(instrument, freqs, t0){
  const nodes = [];
  const voiceGain = audio.createGain();
  voiceGain.gain.value = 1;
  voiceGain.connect(master);
  const dur = 2.4;
  const parts = [];
  for(const f of freqs)
    for(const [ratio, amp] of instrumentPartials(instrument, F_BASE * f))
      parts.push([F_BASE * f * ratio, amp]);
  const power = parts.reduce((s,[,a])=>s+a*a, 0);
  const ampSum = parts.reduce((s,[,a])=>s+a, 0);
  let gain = power > 0 ? 0.10 / Math.sqrt(power / 2) : 0;
  if(gain * ampSum > 0.55) gain = 0.55 / ampSum;
  for(const [hz, amp] of parts){
    if(hz > audio.sampleRate * 0.48) continue;
    const o = audio.createOscillator();
    o.type = "sine"; o.frequency.value = hz;
    const og = audio.createGain();
    og.gain.setValueAtTime(0, t0);
    og.gain.linearRampToValueAtTime(gain * amp, t0 + 0.015);
    og.gain.setValueAtTime(gain * amp, t0 + dur - 0.25);
    og.gain.linearRampToValueAtTime(0, t0 + dur);
    o.connect(og); og.connect(voiceGain);
    o.start(t0); o.stop(t0 + dur + 0.05);
    nodes.push(o);
  }
  activeVoices.push({gain:voiceGain, nodes});
}

async function playSoundfont(instrument, freqs, token){
  const program = SF_PROGRAMS[instrument];
  const btn = $("play");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "サウンドフォント読み込み中…";
  try{
    const data = await loadSoundfont(program);
    if(token !== playToken) return;
    const notes = freqs.map(f=>{
      const midiFloat = 69 + 12 * Math.log2((F_BASE * f) / 440);
      const midi = Math.max(21, Math.min(108, Math.round(midiFloat)));
      const name = SF_NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
      return {name, rate: Math.pow(2, (midiFloat - midi) / 12)};
    });
    const buffers = await Promise.all(
      notes.map(n => decodeNote(program, n.name, data[n.name])));
    if(token !== playToken) return;
    const now = audio.currentTime;
    stopActiveVoices(now);
    const t0 = now + 0.03;
    const nodes = [];
    const voiceGain = audio.createGain();
    voiceGain.gain.value = 1;
    voiceGain.connect(master);
    /* 音量設計: 各音の包絡基準（bufferStats.stat）が
       0.11/sqrt(音数) になるよう合わせ、最悪ピーク和が0.80を
       超える場合だけ全体を下げる。 */
    const target = 0.11 / Math.sqrt(notes.length);
    let gains = buffers.map(b => target / bufferStats(b).stat);
    const peakSum = gains.reduce((s,g,i)=>s + g * bufferStats(buffers[i]).peak, 0);
    if(peakSum > 0.80) gains = gains.map(g => g * 0.80 / peakSum);
    notes.forEach((n, i)=>{
      const buffer = buffers[i];
      const src = audio.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = n.rate;
      const g = gains[i];
      const og = audio.createGain();
      const dur = buffer.duration / n.rate;
      const fadeStart = Math.max(0.1, Math.min(2.45, dur - 0.55));
      const fadeEnd = Math.max(fadeStart + 0.05, Math.min(2.95, dur - 0.03));
      og.gain.setValueAtTime(g, t0);
      og.gain.setValueAtTime(g, t0 + fadeStart);
      og.gain.linearRampToValueAtTime(0, t0 + fadeEnd);
      src.connect(og); og.connect(voiceGain);
      src.start(t0);
      src.stop(t0 + fadeEnd + 0.05);
      nodes.push(src);
    });
    activeVoices.push({gain:voiceGain, nodes});
  }catch(e){
    if(token === playToken)
      $("err").textContent =
        "サウンドフォントを読み込めませんでした（ネットワーク接続が必要です）。";
  }finally{
    if(token === playToken){ btn.disabled = false; btn.textContent = label; }
  }
}

/* 同音重複（1:1など）は試聴では1音にまとめる。同一サンプル・同一正弦の
   同位相重ねは音量が跳ねるだけで、指標側の構成音は変えない。 */
function uniqueFreqs(freqs){
  const seen = new Set(), out = [];
  for(const f of freqs){
    const key = Math.round(12000 * Math.log2(f));
    if(!seen.has(key)){ seen.add(key); out.push(f); }
  }
  return out;
}

$("play").onclick=()=>{
  if(!current) return;
  ensureAudio();
  const token = ++playToken;
  $("err").textContent = "";
  const freqs = uniqueFreqs(current.freqs);
  if(SF_PROGRAMS[current.instrument]){
    playSoundfont(current.instrument, freqs, token);
  }else{
    stopActiveVoices(audio.currentTime);
    playReference(current.instrument, freqs, audio.currentTime + 0.03);
  }
};

/* 楽器を選んだ時点で先読みしておく（初回再生の待ちを減らす） */
instSel.addEventListener("change", ()=>{
  const program = SF_PROGRAMS[instSel.value];
  if(program) loadSoundfont(program).catch(()=>{});
});

instSel.value = "piano";  /* 初期状態からサウンドフォントで鳴るようにする */
refreshPresetMetrics();
renderStabilityTable();
sel.value=10; sel.onchange();  /* 長三和音 4:5:6 */
loadSoundfont(SF_PROGRAMS[instSel.value]).catch(()=>{});
}
