"use strict";
const F_BASE = 261.63;

/* ---- 楽器モデル（励振 → 共振 → 放射） ----
   Python参照実装 calc_4params.py と同一の定義・計算式。
   Gemini Helium の物理モデル案を選別して取り込んだ版。指標計算
   （instrumentPartials）と試聴は同じ INSTRUMENTS の物理パラメータを
   共有し、試聴側だけが時間発展（モードごとの減衰・立ち上がり・
   励振ノイズ）を持つ。ビブラート・残響・ステレオ配置・リミッターの
   ような装飾的処理は入れない。

   部分音振幅 a_n = E(n, f_n) · R(f_n, f0) · H_rad(f_n)（総パワー正規化）
   E = 励振スペクトル: n^-alpha（音源の傾斜）、偶数倍音抑制 even
       （閉管）、励振位置 beta の櫛形特性 |sin(pi·n·beta)|
       （打弦・撥弦位置の節）、励振の低域通過 fcEx [Hz]
       （ハンマーフェルト・マレット・唇・ジェットの接触／応答時間）。
       弦の剛性 inharmB で f_n = n·f0·sqrt(1 + B·n^2)。
       棒・鐘は固有モード比 modes を使い、n の代わりに比で評価する。
   R = 共振体伝達: 胴・管体・響板・共鳴管の2次共振器の並列和。
       body = [[中心Hz, Q, ピーク利得, 音高追随フラグ], ...]。
       各項はピークで利得 g になるよう正規化した帯域通過応答
       g·(u/Q)/sqrt((1-u^2)^2 + (u/Q)^2), u = f/fc。
       （Helium案の g/sqrt(...) は共振点で g·Q 倍に膨らむため、
        ピーク利得として読める形に修正して採用した。）
   H_rad = 放射効率: radHp [Hz] の高域通過（ベル・鐘は低音ほど
       放射されにくい）。
   減衰: tau(f) = 1 / (1/tau0 + pi·lossEta·f)。
       tau0 = 支持部・放射による基準時定数 [s]、
       lossEta = 材料の内部損失係数（周波数比例の損失）。
       tau0=null は持続音（自励発振で損失が補われる）。
   noise = 励振ノイズ（試聴のみ）: 息・弓・リード・打撃の乱流／摩擦を、
       共振体フィルタを通してから加える。level はトーンRMSに対する
       ピーク比 [dB]。指標計算には入れない。
   パラメータは典型的な物理オーダーの近似であり、実測値ではない。 */
const INSTRUMENTS = {
  standard: {name:"標準（1–3倍音）", kind:"reference", partials:[[1,1],[2,0.5],[3,1/3]], tau0:null, attack:0.015, release:0.15, noise:null, sourceDesc:"参照用（物理楽器ではない）", filterDesc:"なし"},
  sine: {name:"純音（サイン波）", kind:"reference", partials:[[1,1]], tau0:null, attack:0.015, release:0.15, noise:null, sourceDesc:"単一正弦波", filterDesc:"なし"},
  piano: {name:"ピアノ", kind:"harmonic", alpha:0.9, beta:0.125, inharmB:0.0004, even:1, max_n:14, fcEx:2800, body:[[220,2.5,0.6,0],[1100,2.0,0.25,0]], radHp:0, tau0:2.6, lossEta:0.0008, dur:5.0, attack:0.003, doubleDecay:0.5, doubletCents:1.8, phase:"velocity", noise:{mode:"attack", centerHz:900, q:0.8, peakDb:-16, decay:0.045}, sourceDesc:"打弦。打弦位置1/8の櫛形特性、弦の剛性による非調和性、ハンマーフェルトの低域通過", filterDesc:"響板共振。複弦結合による二重減衰"},
  organ: {name:"オルガン", kind:"harmonic", alpha:1.15, beta:0, inharmB:0, even:1, max_n:12, fcEx:5500, body:[[480,1.8,0.2,0]], radHp:0, tau0:null, lossEta:0, attack:0.035, release:0.18, noise:{mode:"attack", centerHz:2400, q:4.0, peakDb:-14, decay:0.07}, sourceDesc:"フルーパイプのジェット励振（プリンシパル管）", filterDesc:"管体共振が倍音列を選択。発音過渡のチフは共振経由"},
  strings: {name:"弦楽器（弓）", kind:"harmonic", alpha:1.0, beta:0, inharmB:0, even:1, max_n:16, fcEx:7500, body:[[275,6.0,0.8,0],[540,4.5,0.6,0],[2500,2.5,1.0,0]], radHp:0, tau0:null, lossEta:0, attack:0.12, release:0.22, noise:{mode:"sustain", centerHz:3500, q:0.7, peakDb:-20, decay:0}, sourceDesc:"擦弦。駒にかかる力はのこぎり波状（1/n）", filterDesc:"胴の空気・板共振と駒の丘（約2.5kHz）。弓摩擦ノイズは胴共振経由"},
  flute: {name:"フルート", kind:"harmonic", alpha:1.85, beta:0, inharmB:0, even:1, max_n:8, fcEx:2600, body:[], radHp:0, tau0:null, lossEta:0, attack:0.05, release:0.15, noise:{mode:"sustain", centerRatio:2.0, q:2.0, peakDb:-16, decay:0}, sourceDesc:"エアジェット。基音が支配的で倍音は弱い", filterDesc:"開管共振。息の乱流は気柱共振経由"},
  clarinet: {name:"クラリネット", kind:"harmonic", alpha:1.0, beta:0, inharmB:0, even:0.06, max_n:13, fcEx:4800, body:[[1500,3.0,0.6,0]], radHp:0, tau0:null, lossEta:0, attack:0.04, release:0.15, noise:{mode:"sustain", centerHz:1500, q:1.0, peakDb:-24, decay:0}, sourceDesc:"シングルリードの周期パルス", filterDesc:"円筒閉管のため奇数倍音が支配的。約1.5kHzの共振域"},
  trumpet: {name:"トランペット", kind:"harmonic", alpha:0.95, beta:0, inharmB:0, even:1, max_n:14, fcEx:3200, body:[[1350,2.2,0.45,0]], radHp:750, tau0:null, lossEta:0, attack:0.025, release:0.15, brassK:0.45, noise:{mode:"sustain", centerHz:2500, q:0.8, peakDb:-26, decay:0}, sourceDesc:"唇の振動（バズ）。発音時に高次倍音が先に立つブラスiness", filterDesc:"ベルの放射効率が低音で落ち、基音より2–5倍音が強い"},
  guitar: {name:"ギター（撥弦）", kind:"harmonic", alpha:1.65, beta:0.18, inharmB:0.0001, even:1, max_n:12, fcEx:4500, body:[[98,8.0,0.7,0],[195,5.0,0.75,0],[430,3.0,0.4,0]], radHp:0, tau0:1.4, lossEta:0.0012, dur:3.5, attack:0.003, doubleDecay:0.45, phase:"displacement", noise:{mode:"attack", centerHz:2500, q:0.8, peakDb:-18, decay:0.04}, sourceDesc:"撥弦。三角波状の初期変位と撥弦位置の櫛形特性", filterDesc:"胴の空気共振・表板共振。胴結合による二重減衰"},
  marimba: {name:"マリンバ", kind:"modes", modes:[1,3.92,9.24], alpha:0.5, fcEx:2200, body:[[1,12.0,1.4,1]], radHp:0, tau0:0.95, lossEta:0.0018, dur:2.5, attack:0.002, doubleDecay:0.35, phase:"velocity", noise:{mode:"attack", centerHz:800, q:1.0, peakDb:-16, decay:0.05}, sourceDesc:"棒の固有モード（1 : 3.92 : 9.24 に調律）へのマレット打撃", filterDesc:"基音に同調した共鳴管（高Q）が基音だけを増幅"},
  bell: {name:"鐘（非整数倍音）", kind:"modes", modes:[0.5,1,1.183,1.506,2,2.74,3.36,4.07,5.43], alpha:0.9, fcEx:1800, body:[], radHp:320, tau0:4.8, lossEta:0.00025, dur:7.0, attack:0.002, doubleDecay:0.25, doubletBeatHz:0.9, phase:"velocity", noise:{mode:"attack", centerHz:2500, q:0.7, peakDb:-18, decay:0.06}, sourceDesc:"鐘体の固有モード（ハム・プライム・ティアス・クイント・ノミナル…）", filterDesc:"放射の高域通過。軸対称性の崩れによるモード二重化のうなり。ハムが最も長く残る"},
};
const POWER_REF = INSTRUMENTS.standard.partials.reduce((s,[,a])=>s+a*a, 0);
function filterGain(inst, f, f0){
  let h = 1;
  for(const [fc0, q, gain, track] of inst.body || []){
    const fc = track ? fc0 * f0 : fc0;
    const u = f / fc;
    h += gain * (u / q) / Math.sqrt(Math.pow(1 - u * u, 2) + Math.pow(u / q, 2));
  }
  if(inst.fcEx) h /= Math.sqrt(1 + Math.pow(f / inst.fcEx, 4));
  if(inst.radHp) h /= Math.sqrt(1 + Math.pow(inst.radHp / f, 4));
  return h;
}
function instrumentPartials(key, f0 = F_BASE){
  const inst = INSTRUMENTS[key];
  let raw;
  if(inst.kind === "reference"){
    raw = inst.partials.map(([r,a]) => [r,a]);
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
  const scale = Math.sqrt(POWER_REF / raw.reduce((s,[,a])=>s+a*a, 0));
  return raw.map(([r,a]) => [r, a * scale]);
}
function partialTau(inst, f){
  if(inst.tau0 == null) return null;
  return 1 / (1 / inst.tau0 + Math.PI * (inst.lossEta || 0) * f);
}
function inharmonicity(partials){
  const totalAmp = partials.reduce((s,[,a])=>s+a, 0);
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

/* Node での検証用（ブラウザでは使わない） */
if(typeof module !== "undefined" && module.exports){
  module.exports = {INSTRUMENTS, EXAMPLES, metrics, fromRatios, inharmonicity, instrumentPartials, partialTau};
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
  const [, ,f,inst]=EXAMPLES[sel.value];
  $("cents").value=toCents(f).join(", ");
  $("ratios").value="";
  if(instSel.value !== inst){ instSel.value=inst; refreshPresetMetrics(); }
  update();
};
$("cents").oninput=update;
instSel.onchange=()=>{ refreshPresetMetrics(); update(); };
$("ratios").oninput=()=>{
  const r=$("ratios").value.split(/[,\s:]+/).filter(s=>s!=="").map(Number);
  if(r.length>=2 && r.every(x=>x>0)){
    $("cents").value=toCents(fromRatios(r)).join(", "); update();
  }
};
/* ---- 試聴エンジン（物理モデル、指標計算には影響しない） ----
   INSTRUMENTS の物理パラメータからモード列を生成する。装飾的な
   ビブラート・残響・ステレオ配置・リミッターは入れない。
   - 減衰音（ピアノ・ギター・マリンバ・鐘）: 励振の接触／解放時間に
     相当する短い立ち上がりの後、モードごとに
     tau(f)=1/(1/tau0+pi·lossEta·f) で減衰する。複弦・胴結合・
     モード二重化がある楽器は二重減衰（速い初期減衰＋遅い尾）と
     デチューン／うなりを、同じパラメータから導く。
   - 持続音（オルガン・弦・フルート・クラリネット・トランペット）:
     自励発振の立ち上がりとして、モードごとに共振の蓄積時間で
     振幅が育つ。トランペットは発音時に高次倍音が先に立つ
     ブラスinessを、定常スペクトルへの過渡倍率として入れる。
   - 励振ノイズ（息・弓・リード・打撃）: 白色ノイズを励振帯域と
     共振体（胴・管体）のピーキング特性で整形した波形をあらかじめ
     生成し、ピーク=1に正規化してから加える。共振体を経由しない
     直接加算はしない。ピーク正規化済みなので、ノイズ分も含めて
     最悪ピークを数値で上限内に収められる。
   ゲイン設計（リミッターなし）:
   - 音量は総パワー（RMS）で正規化し、楽器・構成音数によらず
     実効音量を TARGET_RMS に揃える。
   - 同時に、全モードが同位相で重なる最悪ピーク（包絡の過渡倍率と
     ノイズのピーク分を含む）が PEAK_CEILING を超えないよう
     ゲインに天井を掛ける。16音入力でもこの上限は破れない。
   - 再生を重ねたら前のボイスを 8ms 時定数で止める。新ボイスは
     30ms 後に始まるため、重なり時の旧ボイスは上限の約2%まで
     落ちており、合計でも 0.72+0.02 < 1.0 に収まる。 */
const TARGET_RMS = 0.08;
const PEAK_CEILING = 0.72;
let audio=null, master=null, activeVoices=[];
const noiseCache = new Map();

function stopActiveVoices(now){
  for(const v of activeVoices){
    try{
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.008);
      for(const n of v.nodes) n.stop(now + 0.04);
    }catch(e){ /* 既に停止済み */ }
  }
  activeVoices = [];
}
/* モード1本の振幅包絡 level(t) と、その最大倍率（ピーク見積もり用） */
function modeEnvelope(inst, hz, ratio, dur){
  const tau = partialTau(inst, hz);
  const atk = inst.attack;
  if(tau != null){
    const w = inst.doubleDecay ?? 0;
    const fade = Math.min(0.25, dur * 0.08);
    const level = t => {
      if(t <= 0) return 0;
      let v;
      if(t < atk) v = 0.5 - 0.5 * Math.cos(Math.PI * t / atk);
      else{
        const dt = t - atk;
        v = w * Math.exp(-dt / (tau * 0.35))
          + (1 - w) * Math.exp(-dt / (tau * 1.25));
      }
      if(t > dur - fade){
        const u = Math.min(1, (t - (dur - fade)) / fade);
        v *= 0.5 + 0.5 * Math.cos(Math.PI * u);
      }
      return Math.max(0, v);
    };
    return {level, peak: 1};
  }
  const rel = inst.release || 0.15;
  /* 共振の蓄積: 低いモードほど育つのが遅い（Q/(pi·f) の傾向を
     attack を基準に近似）。ブラスinessは高次モードの過渡倍率。 */
  const tauBuild = atk * (0.7 + 0.6 / Math.sqrt(Math.max(0.5, ratio)));
  const brass = inst.brassK
    ? inst.brassK * Math.min(1, Math.max(0, ratio - 1) * 0.25) : 0;
  const level = t => {
    if(t <= 0) return 0;
    let v = (1 - Math.exp(-t / tauBuild))
          * (1 + brass * Math.exp(-t / 0.07));
    if(t > dur - rel){
      const u = Math.min(1, (t - (dur - rel)) / rel);
      v *= 0.5 + 0.5 * Math.cos(Math.PI * u);
    }
    return Math.max(0, v);
  };
  return {level, peak: 1 + brass};
}
function scheduleEnvelope(param, levelFn, t0, dur, peak){
  /* 区間ごとに分けてサンプリングする（立ち上がりの分解能を保つ） */
  const bounds = [0, Math.min(0.01,dur), Math.min(0.05,dur),
                  Math.min(0.2,dur), Math.min(0.8,dur), dur]
    .filter((v,i,a)=>i===0 || v>a[i-1]);
  param.setValueAtTime(0, t0);
  for(let s=0;s<bounds.length-1;s++){
    const a=bounds[s], b=bounds[s+1], n=64;
    const curve = new Float32Array(n);
    for(let i=0;i<n;i++) curve[i] = peak*levelFn(a+(b-a)*i/(n-1));
    param.setValueCurveAtTime(curve, t0+a, b-a);
  }
}
/* RBJ biquad 係数（帯域通過／ピーキング）。励振ノイズ波形の整形用。 */
function biquadCoeffs(type, fc, q, gainDb, fs){
  const w0 = 2*Math.PI*fc/fs, alpha = Math.sin(w0)/(2*q), cos = Math.cos(w0);
  let b0,b1,b2;
  if(type === "bandpass"){ b0 = alpha; b1 = 0; b2 = -alpha; }
  else{
    const A = Math.pow(10, gainDb/40);
    b0 = 1 + alpha*A; b1 = -2*cos; b2 = 1 - alpha*A;
  }
  const a0 = 1 + alpha, a1 = -2*cos, a2 = 1 - alpha;
  return [b0/a0, b1/a0, b2/a0, a1/a0, a2/a0];
}
/* 励振ノイズ波形: 白色ノイズを励振帯域＋共振体ピーキングで整形し、
   ピーク=1に正規化したループ波形を返す（キャッシュ付き）。 */
function excitationNoiseBuffer(inst, meanF0){
  const nz = inst.noise;
  const center = nz.centerHz || nz.centerRatio * meanF0;
  const key = [inst.name, Math.round(center), audio.sampleRate].join("|");
  if(noiseCache.has(key)) return noiseCache.get(key);
  const fs = audio.sampleRate, len = fs * 2;
  let data = new Float64Array(len);
  let seed = 22222;
  for(let i=0;i<len;i++){
    seed = (seed * 1103515245 + 12345) % 2147483648;
    data[i] = seed / 1073741824 - 1;
  }
  const filters = [biquadCoeffs("bandpass", center, nz.q, 0, fs)];
  for(const [fc0, q, gain, track] of inst.body || []){
    const fc = track ? fc0 * meanF0 : fc0;
    if(fc > 40 && fc < fs * 0.45)
      filters.push(biquadCoeffs("peaking", fc, q,
        20 * Math.log10(1 + gain), fs));
  }
  for(const [b0,b1,b2,a1,a2] of filters){
    /* 円環状に2周回して定常化し、ループ境界の不連続をなくす */
    const out = new Float64Array(len);
    let x1=0,x2=0,y1=0,y2=0;
    for(let pass=0; pass<2; pass++){
      for(let i=0;i<len;i++){
        const x = data[i];
        const y = b0*x + b1*x1 + b2*x2 - a1*y1 - a2*y2;
        if(pass === 1) out[i] = y;
        x2=x1; x1=x; y2=y1; y1=y;
      }
    }
    data = out;
  }
  let peak = 0;
  for(let i=0;i<len;i++) peak = Math.max(peak, Math.abs(data[i]));
  const buffer = audio.createBuffer(1, len, fs);
  const ch = buffer.getChannelData(0);
  for(let i=0;i<len;i++) ch[i] = data[i] / peak;
  noiseCache.set(key, buffer);
  return buffer;
}
$("play").onclick=()=>{
  if(!current) return;
  audio = audio || new (window.AudioContext||window.webkitAudioContext)();
  if(audio.state === "suspended") audio.resume();
  if(!master){
    master = audio.createGain();
    master.gain.value = 1;
    master.connect(audio.destination);
  }
  const now = audio.currentTime;
  stopActiveVoices(now);
  const inst = INSTRUMENTS[current.instrument];
  const dur = inst.dur ?? (inst.attack + 2.2 + (inst.release || 0.15));
  const t0 = now + 0.03;
  const nodes = [];
  const voiceGain = audio.createGain();
  voiceGain.gain.value = 1;
  voiceGain.connect(master);

  /* モード列（指標と同じ物理パラメータから導出）。
     複弦・モード二重化は振幅を 1/sqrt(2) ずつに分け総パワーを保つ。 */
  const list = [];
  for(const f of current.freqs){
    const f0 = F_BASE * f;
    for(const [ratio, amp] of instrumentPartials(current.instrument, f0)){
      const hz = f0 * ratio;
      if(inst.doubletCents){
        for(const s of [-1,1])
          list.push({hz, ratio, amp:amp/Math.SQRT2, detune:s*inst.doubletCents/2});
      }else if(inst.doubletBeatHz){
        list.push({hz, ratio, amp:amp/Math.SQRT2, detune:0});
        list.push({hz:hz+inst.doubletBeatHz, ratio, amp:amp/Math.SQRT2, detune:0});
      }else{
        list.push({hz, ratio, amp, detune:0});
      }
    }
  }
  const totalPower = list.reduce((s,p)=>s+p.amp*p.amp, 0);
  const rmsPerGain = Math.sqrt(totalPower / 2);
  let peakPerGain = 0;
  for(const p of list){
    p.env = modeEnvelope(inst, p.hz, p.ratio, dur);
    peakPerGain += Math.abs(p.amp) * p.env.peak;
  }
  const noisePeakRatio = inst.noise
    ? Math.pow(10, inst.noise.peakDb / 20) : 0;
  peakPerGain += noisePeakRatio * rmsPerGain;
  const gain = Math.min(TARGET_RMS / rmsPerGain, PEAK_CEILING / peakPerGain);
  const toneRms = gain * rmsPerGain;

  for(const p of list){
    const o = audio.createOscillator();
    o.type = "sine"; o.frequency.value = p.hz; o.detune.value = p.detune;
    const og = audio.createGain();
    scheduleEnvelope(og.gain, p.env.level, t0, dur, gain * p.amp);
    o.connect(og); og.connect(voiceGain);
    /* 撥弦は初期変位（余弦位相）、打弦・打撃・自励発振は速度励振
       （正弦位相）として位相を決める。ランダム位相は使わない。 */
    const phase = inst.phase === "displacement" ? Math.PI / 2 : 0;
    o.start(Math.max(now, t0 - phase / (2 * Math.PI * p.hz)));
    o.stop(t0 + dur + 0.05); nodes.push(o);
  }

  /* 励振ノイズ（共振体経由・ピーク正規化済み波形） */
  if(inst.noise){
    const nz = inst.noise;
    const meanF0 = Math.exp(current.freqs.reduce(
      (s,f)=>s+Math.log(F_BASE*f), 0) / current.freqs.length);
    const src = audio.createBufferSource();
    src.buffer = excitationNoiseBuffer(inst, meanF0);
    src.loop = true;
    const ng = audio.createGain();
    const nPeak = toneRms * noisePeakRatio;
    const rel = inst.release || 0.15;
    const level = t => {
      if(t <= 0) return 0;
      let v;
      if(nz.mode === "attack"){
        v = (0.5 - 0.5*Math.cos(Math.PI*Math.min(1, t/0.003)))
          * Math.exp(-t / nz.decay);
      }else{
        v = 1 - Math.exp(-t / (inst.attack * 1.5));
        if(t > dur - rel){
          const u = Math.min(1, (t - (dur - rel)) / rel);
          v *= 0.5 + 0.5 * Math.cos(Math.PI * u);
        }
      }
      return Math.max(0, v);
    };
    scheduleEnvelope(ng.gain, level, t0, dur, nPeak);
    src.connect(ng); ng.connect(voiceGain);
    src.start(t0);
    src.stop(t0 + (nz.mode === "attack" ? Math.min(dur, nz.decay * 8) : dur) + 0.05);
    nodes.push(src);
  }
  activeVoices.push({gain:voiceGain, nodes});
};
refreshPresetMetrics();
sel.value=10; sel.onchange();  /* 長三和音 4:5:6 */
}
