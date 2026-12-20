"use strict";
/* 4パラメータ音響モデル v2。
   Python参照実装 calc_4params.py と同一の定義・計算式。
   旧モデルの不整合（順位逆転・手動フラグ・隠れた前提）を直した再設計版。
   定数は暫定値で、聴感較正は未実施。4軸は独立とは主張しない。

   入力: 音の並び（最低音=1の周波数比）、最低音の絶対音高
   （標準条件 C4 = 261.63 Hz）、各音の部分音（標準条件は第1〜第6倍音、
   強さは倍音番号の逆数）。単一の非整数音は部分音リストをそのまま渡す。
   試聴はFluidR3_GMサウンドフォントで、指標は標準条件で計算する。
   試聴サンプルの実スペクトルとは一致しない近似である。 */
const F_BASE = 261.63;
const PARTIALS = [1,2,3,4,5,6].map(m => [m, 1/m]);

/* 試聴用楽器（指標計算には使わない。標準・純音は参照用の正弦合成） */
const INSTRUMENTS = {
  standard: {name:"標準（1–6倍音）"},
  sine: {name:"純音（サイン波）"},
  piano: {name:"ピアノ"},
  organ: {name:"オルガン"},
  strings: {name:"弦楽器（弓）"},
  flute: {name:"フルート"},
  clarinet: {name:"クラリネット"},
  trumpet: {name:"トランペット"},
  guitar: {name:"ギター（撥弦）"},
  marimba: {name:"マリンバ"},
  bell: {name:"鐘（非整数倍音）"},
};

/* 純正度 P: 仮想基音を連続探索し、ガウス一致度（許容幅13セント）×
   倍音番号の重み n^-0.65 の幾何平均。仮想基音が約22Hzを下回る候補は減衰。 */
function purity(freqs, fBase = F_BASE, sigma = 13, alpha = 0.65, fAud = 22){
  let best = 0;
  for(let x = Math.log2(12 / fBase); x < 0.02; x += 2 / 1200){
    const g = Math.pow(2, x);
    let logSum = 0;
    for(const f of freqs){
      const ratio = f / g;
      const n = Math.max(1, Math.round(ratio));
      const err = 1200 * Math.log2(ratio / n);
      const gauss = Math.exp(-0.5 * Math.pow(err / sigma, 2));
      logSum += Math.log(Math.max(1e-8, gauss * Math.pow(n, -alpha)));
    }
    const geo = Math.exp(logSum / freqs.length);
    const aud = 1 / (1 + Math.pow(fAud / (g * fBase), 4));
    best = Math.max(best, geo * Math.pow(aud, 0.4));
  }
  return 100 * best;
}

/* 音色度 T: 最低音との整合度 × 密集していないこと ×
   離れすぎていないこと（1300セント超の空白で減点）。手動ペナルティなし。 */
function timbre(freqs){
  if(freqs.length === 1) return 100;
  let bestH = 0;
  for(const div of [1,2,3,4]){
    const f0 = freqs[0] / div;
    let sum = 0;
    for(const f of freqs){
      const ratio = f / f0;
      const n = Math.max(1, Math.round(ratio));
      const err = 1200 * Math.log2(ratio / n);
      sum += Math.exp(-0.5 * Math.pow(err / 18, 2));
    }
    bestH = Math.max(bestH, sum / freqs.length * Math.pow(div, -0.30));
  }
  const adj = [];
  for(let i = 0; i < freqs.length - 1; i++)
    adj.push(1200 * Math.log2(freqs[i+1] / freqs[i]));
  const nonCrowd = adj.reduce((s,a) => s + 1 - Math.exp(-Math.pow(a / 380, 1.5)), 0) / adj.length;
  const cohesion = Math.exp(-Math.pow(Math.max(0, (Math.max(...adj) - 1300) / 1400), 2));
  return 100 * bestH * (0.35 + 0.65 * nonCrowd) * cohesion;
}

/* ルート候補スペクトラム: ピッチクラス円環上で倍音1,3,5,7の型を当てはめる */
function spectrumScores(freqs, sigma = 18, gamma = 0.55){
  const harms = [1,3,5,7];
  const tmplC = harms.map(m => (1200 * Math.log2(m)) % 1200);
  const tmplW = harms.map(m => Math.pow(m, -gamma));
  const pcs = [];
  for(const p of freqs.map(f => (1200 * Math.log2(f)) % 1200).sort((a,b)=>a-b)){
    if(!pcs.length || pcs.every(q => Math.min(Math.abs(p-q), 1200-Math.abs(p-q)) > 5))
      pcs.push(p);
  }
  const scores = [];
  for(let i = 0; i < 240; i++){
    const c = i * 5;
    let total = 0;
    for(const p of pcs){
      let best = 0;
      for(let k = 0; k < harms.length; k++){
        const d = Math.abs(p - (c + tmplC[k]) % 1200);
        const dist = Math.min(d, 1200 - d);
        best = Math.max(best, tmplW[k] * Math.exp(-0.5 * Math.pow(dist / sigma, 2)));
      }
      total += best;
    }
    scores.push(total);
  }
  return scores;
}

/* 選択肢数 U・安定度・主要山数・拮抗度。
   安定度 = 100*exp(-0.35*(U-1)) は表示用換算で独立量ではない。 */
function rootAmbiguity(freqs, sigma = 18, beta = 9){
  const scores = spectrumScores(freqs, sigma);
  const maxS = Math.max(...scores);
  const step = 5;
  const effWidth = normalized => {
    const exps = normalized.map(v => Math.exp(beta * (v - 1)));
    const total = exps.reduce((a,b)=>a+b, 0);
    let entropy = 0;
    for(const e of exps){
      const p = e / total;
      if(p > 1e-12) entropy -= p * Math.log(p);
    }
    return step * Math.exp(entropy);
  };
  const width = effWidth(scores.map(s => s / maxS));
  const ref = effWidth(Array.from({length:240}, (_,i) =>
    Math.exp(-0.5 * Math.pow(Math.min(i*step, 1200-i*step) / sigma, 2))));
  const u = Math.max(1, width / ref);
  const stability = 100 * Math.exp(-0.35 * (u - 1));
  const peaks = [];
  for(let i = 0; i < 240; i++){
    if(scores[i] >= scores[(i+239)%240] && scores[i] >= scores[(i+1)%240]
       && scores[i] >= 0.4 * maxS)
      peaks.push([scores[i], i * step]);
  }
  peaks.sort((a,b)=>b[0]-a[0]);
  const merged = [];
  for(const [sv, c] of peaks){
    if(merged.every(([,mc]) => Math.min(Math.abs(c-mc), 1200-Math.abs(c-mc)) > 40))
      merged.push([sv, c]);
  }
  const nPeaks = merged.filter(([sv]) => sv >= 0.8 * maxS).length;
  const rivalry = merged.length >= 2 ? merged[1][0] / merged[0][0] : 0;
  return {u, stability, peaks:nPeaks, rivalry};
}

function pairRoughness(partials){
  let total = 0;
  for(let a = 0; a < partials.length; a++) for(let b = a+1; b < partials.length; b++){
    const [hz1, amp1] = partials[a], [hz2, amp2] = partials[b];
    const df = Math.abs(hz2 - hz1);
    if(df < 0.1) continue;
    const x = 0.24 / (0.021 * Math.min(hz1, hz2) + 19) * df;
    const curve = Math.max(0, 5.5318 * (Math.exp(-3.5*x) - Math.exp(-5.75*x)));
    total += Math.sqrt(amp1 * amp2) * curve;
  }
  return total;
}

/* 濁り度: 多音では各音単体の内部粗さを差し引く。
   単一非整数音（single）は部分音リスト自身の干渉を測る。 */
function roughness(freqs, single = false){
  let raw;
  if(single){
    raw = pairRoughness(freqs.map((f,j) => [F_BASE * f, 1 / (1 + 0.5 * j)]));
  }else{
    const all = [];
    let selfRaw = 0;
    for(const f of freqs){
      const note = PARTIALS.map(([m,amp]) => [F_BASE * f * m, amp]);
      all.push(...note);
      selfRaw += pairRoughness(note);
    }
    raw = Math.max(0, pairRoughness(all) - selfRaw);
  }
  return [raw, Math.log2(1 + raw)];
}

function metrics(freqs, single = false){
  const root = rootAmbiguity(freqs);
  const [raw, rLog] = roughness(freqs, single);
  return {p:purity(freqs), t:timbre(freqs), stability:root.stability,
          u:root.u, peaks:root.peaks, rivalry:root.rivalry, raw, rLog};
}

const fromRatios = r => r.map(x => x / r[0]);
const fromCents  = c => c.map(x => Math.pow(2, x/1200));
const toCents    = f => f.map(x => Math.round(1200*Math.log2(x/f[0])*10)/10);

/* ---- 和音プリセット（11-limitまで）: [グループ, 名前, 周波数比, single]（single=trueは単一音の部分音リスト） ---- */
const EXAMPLES = [
  ["基本", "自然倍音 1:2:3:4", fromRatios([1,2,3,4]), false],
  ["3-limit", "完全五度 2:3", fromRatios([2,3]), false],
  ["3-limit", "完全四度 3:4", fromRatios([3,4]), false],
  ["3-limit", "sus4 6:8:9", fromRatios([6,8,9]), false],
  ["3-limit", "sus2 8:9:12", fromRatios([8,9,12]), false],
  ["3-limit", "五度堆積 4:6:9", fromRatios([4,6,9]), false],
  ["3-limit", "四度堆積 9:12:16", fromRatios([9,12,16]), false],
  ["3-limit", "ピタゴラス長三和音 64:81:96", fromRatios([64,81,96]), false],
  ["3-limit", "ピタゴラス短三和音 54:64:81", fromRatios([54,64,81]), false],
  ["3-limit", "ピタゴラスm7 54:64:81:96", fromRatios([54,64,81,96]), false],
  ["5-limit", "長三和音 4:5:6", fromRatios([4,5,6]), false],
  ["5-limit", "短三和音 10:12:15", fromRatios([10,12,15]), false],
  ["5-limit", "増三和音 16:20:25", fromRatios([16,20,25]), false],
  ["5-limit", "減三和音 45:54:64", fromRatios([45,54,64]), false],
  ["5-limit", "M7 8:10:12:15", fromRatios([8,10,12,15]), false],
  ["5-limit", "m7 10:12:15:18", fromRatios([10,12,15,18]), false],
  ["5-limit", "属七（9/5型）20:25:30:36", fromRatios([20,25,30,36]), false],
  ["5-limit", "長6 12:15:18:20", fromRatios([12,15,18,20]), false],
  ["5-limit", "短6 30:36:45:50", fromRatios([30,36,45,50]), false],
  ["5-limit", "add9 8:9:10:12", fromRatios([8,9,10,12]), false],
  ["5-limit", "M9 8:9:10:12:15", fromRatios([8,9,10,12,15]), false],
  ["5-limit", "m9 20:24:30:36:45", fromRatios([20,24,30,36,45]), false],
  ["5-limit", "半減七 45:54:64:81", fromRatios([45,54,64,81]), false],
  ["7-limit", "調和7th 4:5:6:7", fromRatios([4,5,6,7]), false],
  ["7-limit", "オープン 2:3:5:7", fromRatios([2,3,5,7]), false],
  ["7-limit", "セプティマルマイナー 6:7:9", fromRatios([6,7,9]), false],
  ["7-limit", "セプティマルm7 12:14:18:21", fromRatios([12,14,18,21]), false],
  ["7-limit", "サブメジャー 14:18:21", fromRatios([14,18,21]), false],
  ["7-limit", "セプティマルsus4 14:16:21", fromRatios([14,16,21]), false],
  ["7-limit", "属七・五度省略 4:5:7", fromRatios([4,5,7]), false],
  ["7-limit", "半減七 5:6:7:9", fromRatios([5,6,7,9]), false],
  ["7-limit", "減七 30:35:42:50", fromRatios([30,35,42,50]), false],
  ["7-limit", "調和9th 8:9:10:12:14", fromRatios([8,9,10,12,14]), false],
  ["11-limit", "11th倍音和音 8:9:10:11", fromRatios([8,9,10,11]), false],
  ["11-limit", "長三和音+11th密集 8:10:11:12", fromRatios([8,10,11,12]), false],
  ["11-limit", "中立三度 18:22:27", fromRatios([18,22,27]), false],
  ["11-limit", "中立三度m7 18:22:27:33", fromRatios([18,22,27,33]), false],
  ["11-limit", "11/8増四度 8:11:12", fromRatios([8,11,12]), false],
  ["11-limit", "11/8+調和7th 8:11:14", fromRatios([8,11,14]), false],
  ["11-limit", "中立二度 10:11:15", fromRatios([10,11,15]), false],
  ["11-limit", "中立七度 6:9:11", fromRatios([6,9,11]), false],
  ["11-limit", "11-limit三和音 11:14:18", fromRatios([11,14,18]), false],
  ["11-limit", "セプティマル+11th 6:7:9:11", fromRatios([6,7,9,11]), false],
  ["11-limit", "調和7th+11th 4:5:6:7:11", fromRatios([4,5,6,7,11]), false],
  ["11-limit", "オープン 2:3:5:7:11", fromRatios([2,3,5,7,11]), false],
  ["その他・比較", "m7(add4) 密集", fromCents([0,315.6,498,702,1017.6]), false],
  ["その他・比較", "m7(11) オープン", fromCents([0,315.6,702,1017.6,1698]), false],
  ["その他・比較", "aug (12平均律)", fromCents([0,400,800]), false],
  ["その他・比較", "dim7 (12平均律)", fromCents([0,300,600,900]), false],
  ["その他・比較", "長三和音 (12平均律)", fromCents([0,400,700]), false],
  ["その他・比較", "半音クラスター (4音)", fromCents([0,100,200,300]), false],
  ["その他・比較", "鐘の部分音 (ハム基準)", [1,2,2.366,3.012,4,5.48,6.72,8.14,10.86], true],
];

/* ---- 一般的な和音の安定表: [名前, 整数比] ----
   ルートポジションの密集配置、構成比は純正比。標準条件で計算する。
   定数は暫定値で聴感較正は未実施。 */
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
  module.exports = {INSTRUMENTS, EXAMPLES, COMMON_CHORDS, metrics, fromRatios, fromCents, spectrumScores};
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
let singleMode = false;  /* 単一音の部分音リストとして計算するか（鐘プリセット） */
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
    ["純正度 P", m.p, m.p.toFixed(1), "#0d9488"],
    ["音色度 T", m.t, m.t.toFixed(1), "#7c3aed"],
    ["安定度", m.stability, Math.round(m.stability), pointColor(m.stability,0)],
    ["選択肢数 U", Math.min(100,(m.u-1)*20), m.u.toFixed(2), "#ea580c"],
    ["主要山数", Math.min(100,m.peaks*12.5), m.peaks, "#ea580c"],
    ["拮抗度", m.rivalry*100, m.rivalry.toFixed(2), "#ea580c"],
    ["濁り度 R_log", Math.min(100,m.rLog*25), m.rLog.toFixed(2), "#64748b"],
    ["R_raw（上限なし）", Math.min(100,m.raw*12), m.raw.toFixed(2), "#94a3b8"],
  ];
  $("bars").innerHTML = rows.map(([n,w,v,c])=>
    `<div class="bar"><span>${n}</span><div class="track">`+
    `<div class="fill" style="width:${w}%;background:${c}"></div></div>`+
    `<span class="val">${v}</span></div>`).join("");
}

function refreshPresetMetrics(){
  presetMetrics = EXAMPLES.map(([, , f, single]) => metrics(f, single));
}

/* 一般的な和音の安定表（標準条件）。安定度の高い順（同点は選択肢数Uの
   小さい順、さらに純正度Pの高い順）。行をクリックすると入力へ読み込む。 */
function renderStabilityTable(){
  const rows = COMMON_CHORDS.map(([name, ratios], i) => ({
    i, name, ratios, m: metrics(fromRatios(ratios)),
  })).sort((a,b) =>
    b.m.stability - a.m.stability || a.m.u - b.m.u || b.m.p - a.m.p);
  $("stability-body").innerHTML = rows.map(({i, name, ratios, m}, rank) =>
    `<tr data-index="${i}" title="クリックで入力へ読み込む">`+
    `<td class="num">${rank+1}</td><td>${name}</td>`+
    `<td class="num">${ratios.join(":")}</td>`+
    `<td class="num"><span class="dot" style="background:${pointColor(m.stability,m.rLog)}"></span>${Math.round(m.stability)}</td>`+
    `<td class="num">${m.u.toFixed(2)}</td>`+
    `<td class="num">${m.peaks}</td><td class="num">${m.rivalry.toFixed(2)}</td>`+
    `<td class="num">${m.p.toFixed(1)}</td><td class="num">${m.t.toFixed(1)}</td>`+
    `<td class="num">${m.rLog.toFixed(2)}</td></tr>`).join("");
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
  const m = metrics(freqs, singleMode);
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
  const [, ,f,single]=EXAMPLES[sel.value];
  singleMode = !!single;
  $("cents").value=toCents(f).join(", ");
  $("ratios").value="";
  update();
};
$("cents").oninput=()=>{ singleMode=false; update(); };
instSel.onchange=()=>{ update(); };  /* 楽器は試聴のみ。指標は標準条件 */
$("stability-body").addEventListener("click", e=>{
  const tr = e.target.closest("tr[data-index]");
  if(!tr) return;
  const [, ratios] = COMMON_CHORDS[Number(tr.dataset.index)];
  $("cents").value = toCents(fromRatios(ratios)).join(", ");
  $("ratios").value = ratios.join(",");
  singleMode = false;
  sel.selectedIndex = -1;
  update();
});
$("ratios").oninput=()=>{
  const r=$("ratios").value.split(/[,\s:]+/).filter(s=>s!=="").map(Number);
  if(r.length>=2 && r.every(x=>x>0)){
    singleMode = false;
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
   - 標準（1–6倍音）と純音は参照用のため正弦合成。
   - 4パラメータ指標は標準条件（C4、第1〜第6倍音）で計算し、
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
  const refPartials = instrument === "sine" ? [[1,1]] : PARTIALS;
  for(const f of freqs)
    for(const [ratio, amp] of refPartials)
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
