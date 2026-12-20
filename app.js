"use strict";
const F_BASE = 261.63;

/* ---- 楽器モデル（ソース・フィルター） ----
   Python参照実装 calc_4params.py と同一の定義・計算式。
   部分音振幅 a_n = S(n) * H(f_n)。S=音源スペクトル（傾斜 alpha、
   偶数倍音抑制 even、励振位置の櫛形特性 comb_beta、弦の非調和性
   inharmonic_B、固有モード modes）、H=フィルター伝達（絶対周波数の
   共振 formants [Hz,利得,幅oct,音高追随]、低域/高域通過）。
   env は時間特性（tau0=null は持続音、部分音ごとの減衰
   tau(f)=tau0/(1+(f/tau_ref)^tau_gamma)）、noise は
   [レベル,中心Hz,Q,"attack"|"sustain"] で試聴のみに使う。
   パラメータは典型的な物理特性の近似であり、実測値ではない。 */
const INSTRUMENTS = {
  standard: {"name": "標準（1–3倍音）", "kind": "reference", "partials": [[1, 1], [2, 0.5], [3, 0.3333333333333333]], "env": {"attack": 0.03, "tau0": null, "release": 0.3}, "noise": null, "sourceDesc": "参照用（物理楽器ではない）", "filterDesc": "なし"},
  sine: {"name": "純音（サイン波）", "kind": "reference", "partials": [[1, 1]], "env": {"attack": 0.03, "tau0": null, "release": 0.3}, "noise": null, "sourceDesc": "単一正弦波", "filterDesc": "なし"},
  piano: {"name": "ピアノ", "kind": "harmonic", "alpha": 0.85, "comb_beta": 0.125, "inharmonic_B": 0.0004, "max_n": 14, "formants": [[250, 0.8, 0.7, 0], [1200, 0.3, 0.8, 0]], "lowpass": [3000, 2], "env": {"attack": 0.004, "tau0": 2.4, "tau_ref": 900, "tau_gamma": 1.0, "dur": 4.5}, "noise": [0.04, 400, 0.8, "attack"], "sourceDesc": "打弦。打弦位置1/8の櫛形特性と弦の非調和性", "filterDesc": "響板の共振＋ハンマーフェルトの低域通過"},
  organ: {"name": "オルガン", "kind": "harmonic", "alpha": 1.15, "max_n": 12, "formants": [[500, 0.25, 0.7, 0]], "lowpass": [6000, 1], "env": {"attack": 0.045, "tau0": null, "release": 0.25}, "noise": [0.05, 3000, 0.6, "attack"], "sourceDesc": "フルーパイプのジェット励振（プリンシパル管）", "filterDesc": "管体共振が倍音列を選択。発音時のチフ（息ノイズ）"},
  strings: {"name": "弦楽器（弓）", "kind": "harmonic", "alpha": 1.05, "max_n": 16, "formants": [[270, 0.9, 0.35, 0], [550, 0.7, 0.4, 0], [2500, 1.2, 0.5, 0]], "lowpass": [8000, 1], "env": {"attack": 0.18, "tau0": null, "release": 0.35}, "noise": [0.02, 3500, 0.6, "sustain"], "sourceDesc": "擦弦。駒にかかる力はのこぎり波状（1/n）", "filterDesc": "胴の共振（空気・板）と駒の丘（約2.5kHz）＋弓ノイズ"},
  flute: {"name": "フルート", "kind": "harmonic", "alpha": 1.9, "max_n": 8, "formants": [], "lowpass": [3000, 1], "env": {"attack": 0.06, "tau0": null, "release": 0.2}, "noise": [0.06, 1800, 0.7, "sustain"], "sourceDesc": "エアジェット。基音が支配的で倍音は弱い", "filterDesc": "開管共振＋息ノイズ"},
  clarinet: {"name": "クラリネット", "kind": "harmonic", "alpha": 1.0, "even": 0.06, "max_n": 13, "formants": [[1500, 0.6, 0.6, 0]], "lowpass": [5000, 1], "env": {"attack": 0.05, "tau0": null, "release": 0.2}, "noise": [0.015, 2500, 0.8, "sustain"], "sourceDesc": "シングルリードの周期パルス", "filterDesc": "閉管（円筒管）のため奇数倍音が支配的。約1.5kHzに共振域"},
  trumpet: {"name": "トランペット", "kind": "harmonic", "alpha": 1.0, "max_n": 14, "formants": [[1400, 0.4, 0.6, 0]], "lowpass": [2800, 2], "highpass": [900, 2], "env": {"attack": 0.03, "tau0": null, "release": 0.2}, "noise": [0.01, 2500, 0.8, "sustain"], "sourceDesc": "唇の振動（バズ）", "filterDesc": "ベルの放射効率が低音で落ち、基音より2–5倍音が強い"},
  guitar: {"name": "ギター（撥弦）", "kind": "harmonic", "alpha": 1.6, "comb_beta": 0.18, "max_n": 12, "formants": [[100, 0.8, 0.4, 0], [200, 0.9, 0.4, 0], [450, 0.5, 0.5, 0]], "lowpass": [5000, 1], "env": {"attack": 0.004, "tau0": 1.3, "tau_ref": 700, "tau_gamma": 1.0, "dur": 3.0}, "noise": [0.03, 2500, 0.8, "attack"], "sourceDesc": "撥弦。三角波状の初期変位（1/n^2寄り）と撥弦位置の櫛形特性", "filterDesc": "胴の空気共振・表板共振"},
  marimba: {"name": "マリンバ", "kind": "modes", "modes": [1, 3.92, 9.24], "alpha": 0.5, "formants": [[1, 1.5, 0.3, 1]], "lowpass": [2500, 2], "env": {"attack": 0.003, "tau0": 0.9, "tau_ref": 600, "tau_gamma": 1.2, "dur": 2.5}, "noise": [0.05, 800, 0.8, "attack"], "sourceDesc": "棒の固有モード（1 : 3.92 : 9.24 に調律）へのマレット打撃", "filterDesc": "基音に同調した共鳴管が基音だけを増幅"},
  bell: {"name": "鐘（非整数倍音）", "kind": "modes", "modes": [0.5, 1, 1.183, 1.506, 2, 2.74, 3.36, 4.07, 5.43], "alpha": 1.0, "formants": [], "lowpass": [900, 2], "highpass": [300, 2], "env": {"attack": 0.003, "tau0": 4.5, "tau_ref": 500, "tau_gamma": 1.0, "dur": 6.0}, "noise": [0.06, 2500, 0.7, "attack"], "sourceDesc": "鐘体の固有モード（ハム・プライム・ティアス・クイント・ノミナル…）", "filterDesc": "打撃の低域通過＋放射の高域通過。ハムが最も長く残る"},
};
const POWER_REF = INSTRUMENTS.standard.partials.reduce((s,[,a])=>s+a*a, 0);
function filterGain(inst, f, f0){
  let h = 1;
  for(const [freq, gain, width, track] of inst.formants || []){
    const fc = track ? freq * f0 : freq;
    h += gain * Math.exp(-0.5 * Math.pow(Math.log2(f / fc) / width, 2));
  }
  if(inst.lowpass){
    const [fc, order] = inst.lowpass;
    h /= Math.sqrt(1 + Math.pow(f / fc, 2 * order));
  }
  if(inst.highpass){
    const [fc, order] = inst.highpass;
    h /= Math.sqrt(1 + Math.pow(fc / f, 2 * order));
  }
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
      const ratio = n * Math.sqrt(1 + (inst.inharmonic_B || 0) * n * n);
      const f = f0 * ratio;
      if(f > 14000) break;
      let amp = Math.pow(n, -inst.alpha);
      if(n % 2 === 0) amp *= (inst.even ?? 1);
      if(inst.comb_beta) amp *= Math.abs(Math.sin(Math.PI * n * inst.comb_beta));
      amp *= filterGain(inst, f, f0);
      raw.push([ratio, amp]);
    }
  }
  const scale = Math.sqrt(POWER_REF / raw.reduce((s,[,a])=>s+a*a, 0));
  return raw.map(([r,a]) => [r, a * scale]);
}
function partialTau(inst, f){
  const env = inst.env;
  if(env.tau0 == null) return null;
  return env.tau0 / (1 + Math.pow(f / env.tau_ref, env.tau_gamma));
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
let audio=null, noiseBuffer=null;
$("play").onclick=()=>{
  if(!current) return;
  audio = audio || new (window.AudioContext||window.webkitAudioContext)();
  if(audio.state === "suspended") audio.resume();
  const inst = INSTRUMENTS[current.instrument];
  const env = inst.env;
  const dur = env.dur ?? (env.attack + 2.2 + (env.release || 0.25));
  const t0 = audio.currentTime;
  /* 構成音ごとにフィルター共振（絶対周波数）を通した部分音列を作る */
  const notes = current.freqs.map(f => instrumentPartials(current.instrument, F_BASE * f));
  const ampSum = Math.max(...notes.map(p => p.reduce((s,[,a])=>s+a, 0)));
  const peak = 0.5 / (current.freqs.length * ampSum);
  current.freqs.forEach((f, j) => {
    for(const [ratio, amp] of notes[j]){
      const hz = F_BASE * f * ratio;
      const o = audio.createOscillator();
      o.type = "sine"; o.frequency.value = hz;
      const og = audio.createGain();
      const level = peak * amp;
      og.gain.setValueAtTime(0, t0);
      og.gain.linearRampToValueAtTime(level, t0 + env.attack);
      const tau = partialTau(inst, hz);  /* 高い部分音ほど速く減衰 */
      if(tau != null){
        og.gain.setTargetAtTime(0, t0 + env.attack, tau);
      }else{
        const rel = env.release || 0.25;
        og.gain.setValueAtTime(level, t0 + dur - rel);
        og.gain.linearRampToValueAtTime(0, t0 + dur);
      }
      o.connect(og); og.connect(audio.destination);
      o.start(t0); o.stop(t0 + dur + 0.1);
    }
  });
  /* ノイズ成分（息・弓・打撃）。指標計算には入れず試聴のみ */
  if(inst.noise){
    const [level, center, q, mode] = inst.noise;
    if(!noiseBuffer){
      noiseBuffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
      const ch = noiseBuffer.getChannelData(0);
      for(let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    const src = audio.createBufferSource();
    src.buffer = noiseBuffer; src.loop = true;
    const bp = audio.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = center; bp.Q.value = q;
    const ng = audio.createGain();
    const nLevel = level * 0.4 / Math.sqrt(current.freqs.length);
    ng.gain.setValueAtTime(0, t0);
    if(mode === "attack"){
      ng.gain.linearRampToValueAtTime(nLevel, t0 + 0.005);
      ng.gain.setTargetAtTime(0, t0 + 0.005, 0.06);
      src.stop(t0 + 0.6);
    }else{
      ng.gain.linearRampToValueAtTime(nLevel, t0 + env.attack);
      const rel = env.release || 0.25;
      ng.gain.setValueAtTime(nLevel, t0 + dur - rel);
      ng.gain.linearRampToValueAtTime(0, t0 + dur);
      src.stop(t0 + dur + 0.1);
    }
    src.connect(bp); bp.connect(ng); ng.connect(audio.destination);
    src.start(t0);
  }
};
refreshPresetMetrics();
sel.value=10; sel.onchange();  /* 長三和音 4:5:6 */
}
