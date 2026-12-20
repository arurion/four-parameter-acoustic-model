"use strict";
const F_BASE = 261.63;

/* ---- 楽器の音色 = 部分音列 [[周波数比, 振幅], ...] ----
   Python参照実装 calc_4params.py と同一の定義。各楽器の典型的な
   倍音構成の近似であり、実測値ではない。env は試聴用エンベロープ
   （attack 秒、tau = 減衰の時定数。null なら持続音、dur = 全長 秒）。 */
const pianoPartials = () => {
  const p = [];
  for(let n = 1; n <= 8; n++)
    p.push([n * Math.sqrt(1 + 0.0004 * n * n), 1 / Math.pow(n, 1.3)]);
  return p;
};
const harm = amps => amps.map((a, i) => [i + 1, a]);
const INSTRUMENTS = {
  standard: {name:"標準（1–3倍音）", partials:[[1,1],[2,1/2],[3,1/3]],
             env:{attack:0.03, tau:null, dur:2.4}},
  sine:     {name:"純音（サイン波）", partials:[[1,1]],
             env:{attack:0.03, tau:null, dur:2.4}},
  piano:    {name:"ピアノ", partials:pianoPartials(),
             env:{attack:0.005, tau:0.9, dur:3.5}},
  organ:    {name:"オルガン", partials:harm([1,0.7,0.45,0.3,0.18,0.12,0.07,0.05]),
             env:{attack:0.05, tau:null, dur:2.4}},
  strings:  {name:"弦楽器（弓）",
             partials:Array.from({length:10},(_,i)=>[i+1, 1/(i+1)]),
             env:{attack:0.25, tau:null, dur:2.8}},
  flute:    {name:"フルート", partials:[[1,1],[2,0.35],[3,0.1],[4,0.03]],
             env:{attack:0.08, tau:null, dur:2.4}},
  clarinet: {name:"クラリネット", partials:[1,3,5,7,9].map(n=>[n, 1/n]),
             env:{attack:0.06, tau:null, dur:2.4}},
  trumpet:  {name:"トランペット", partials:harm([0.6,0.85,1,0.9,0.65,0.45,0.3,0.18]),
             env:{attack:0.04, tau:null, dur:2.4}},
  guitar:   {name:"ギター（撥弦）",
             partials:Array.from({length:8},(_,i)=>[i+1, 1/Math.pow(i+1,1.6)]),
             env:{attack:0.005, tau:0.5, dur:2.5}},
  marimba:  {name:"マリンバ", partials:[[1,1],[3.9,0.4],[9.8,0.15]],
             env:{attack:0.003, tau:0.35, dur:2.0}},
  bell:     {name:"鐘（非整数倍音）", partials:[[1,1],[2.756,0.6],[5.404,0.4],[8.933,0.25]],
             env:{attack:0.003, tau:1.8, dur:5.0}},
};
/* 楽器間で総パワーを揃える正規化（標準のパワーが基準） */
const POWER_REF = INSTRUMENTS.standard.partials.reduce((s,[,a])=>s+a*a, 0);
for(const inst of Object.values(INSTRUMENTS)){
  const scale = Math.sqrt(POWER_REF /
    inst.partials.reduce((s,[,a])=>s+a*a, 0));
  inst.partials = inst.partials.map(([r,a])=>[r, a*scale]);
}
function inharmonicity(partials){
  const totalAmp = partials.reduce((s,[,a])=>s+a, 0);
  let dev = 0;
  for(const [ratio, amp] of partials){
    const nj = Math.max(1, Math.round(ratio));
    dev += amp * Math.abs(1200 * Math.log2(ratio / nj));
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
  raw *= Math.exp(-0.002 * inharmonicity(INSTRUMENTS[instrument].partials));
  return Math.min(99, Math.round(raw * 100));
}
function roughness(freqs, instrument){
  const partials = [];
  freqs.forEach((f, j) => {
    for(const [ratio, amp] of INSTRUMENTS[instrument].partials)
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
  ["その他・比較", "鐘・金属音 (非整数倍音)", [1,2.756,5.404,8.933], "bell"],
];

/* Node での検証用（ブラウザでは使わない） */
if(typeof module !== "undefined" && module.exports){
  module.exports = {INSTRUMENTS, EXAMPLES, metrics, fromRatios, inharmonicity};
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
let audio=null;
$("play").onclick=()=>{
  if(!current) return;
  audio = audio || new (window.AudioContext||window.webkitAudioContext)();
  if(audio.state === "suspended") audio.resume();
  const inst = INSTRUMENTS[current.instrument];
  const {attack, tau, dur} = inst.env;
  const t0=audio.currentTime;
  const ampSum = inst.partials.reduce((s,[,a])=>s+a, 0);
  const peak = 0.5 / (current.freqs.length * ampSum);
  for(const f of current.freqs){
    const gain=audio.createGain();
    gain.gain.setValueAtTime(0,t0);
    gain.gain.linearRampToValueAtTime(peak,t0+attack);
    if(tau){
      gain.gain.setTargetAtTime(0,t0+attack,tau);
    }else{
      gain.gain.setValueAtTime(peak,t0+dur-0.8);
      gain.gain.linearRampToValueAtTime(0,t0+dur);
    }
    gain.connect(audio.destination);
    for(const [ratio, amp] of inst.partials){
      const o=audio.createOscillator();
      o.type="sine"; o.frequency.value=F_BASE*f*ratio;
      const og=audio.createGain(); og.gain.value=amp;
      o.connect(og); og.connect(gain);
      o.start(t0); o.stop(t0+dur+0.1);
    }
  }
};
refreshPresetMetrics();
sel.value=10; sel.onchange();  /* 長三和音 4:5:6 */
}
