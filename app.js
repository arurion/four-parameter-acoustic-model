"use strict";
const F_BASE = 261.63;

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
function timbre(freqs, inh){
  const span = Math.log2(freqs[freqs.length-1] / freqs[0]);
  const s = 1 - Math.exp(-0.7 * span * span);
  const jump = Math.min(1, Math.log2(freqs[1] / freqs[0]));
  let raw = 0.65 * s + 0.35 * jump;
  if(inh) raw *= 0.88;
  return Math.min(99, Math.round(raw * 100));
}
function roughness(freqs, inh){
  const partials = [];
  freqs.forEach((f, j) => {
    if(inh) partials.push([j, F_BASE * f, 1 / (1 + 0.4 * j)]);
    else for(const m of [1,2,3]) partials.push([j, F_BASE * f * m, 1 / m]);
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
function metrics(freqs, inh){
  const width = spectrumWidth(freqs);
  const u = Math.max(1, width / W0);
  const stability = Math.round(Math.exp(-0.32 * (u - 1)) * 100);
  const [raw, rLog] = roughness(freqs, inh);
  return {p:purity(freqs), t:timbre(freqs,inh), stability, u, raw, rLog};
}
const fromRatios = r => r.map(x => x / r[0]);
const fromCents  = c => c.map(x => Math.pow(2, x/1200));
const toCents    = f => f.map(x => Math.round(1200*Math.log2(x/f[0])*10)/10);

const EXAMPLES = [
  ["自然倍音 1:2:3:4", fromRatios([1,2,3,4]), false],
  ["長三和音 4:5:6", fromRatios([4,5,6]), false],
  ["短三和音 10:12:15", fromRatios([10,12,15]), false],
  ["セプティマルマイナー 6:7:9", fromRatios([6,7,9]), false],
  ["調和7th 4:5:6:7", fromRatios([4,5,6,7]), false],
  ["オープン 2:3:5:7", fromRatios([2,3,5,7]), false],
  ["M7 8:10:12:15", fromRatios([8,10,12,15]), false],
  ["add9 8:9:10:12", fromRatios([8,9,10,12]), false],
  ["m7 10:12:15:18", fromRatios([10,12,15,18]), false],
  ["m7(add4) 密集", fromCents([0,315.6,498,702,1017.6]), false],
  ["m7(11) オープン", fromCents([0,315.6,702,1017.6,1698]), false],
  ["aug (12平均律)", fromCents([0,400,800]), false],
  ["dim7 (12平均律)", fromCents([0,300,600,900]), false],
  ["長三和音 (12平均律)", fromCents([0,400,700]), false],
  ["半音クラスター (4音)", fromCents([0,100,200,300]), false],
  ["鐘・金属音 (非整数倍音)", [1,2.756,5.404,8.933], true],
];
const presetMetrics = EXAMPLES.map(([n,f,i]) => metrics(f,i));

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

const $ = id => document.getElementById(id);
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
let current = null;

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
  EXAMPLES.forEach(([name],i)=>{
    const m=presetMetrics[i];
    ctx.beginPath(); ctx.arc(X(m.p),Y(m.t),6,0,7);
    ctx.fillStyle=pointColor(m.stability,m.rLog); ctx.fill();
    ctx.fillStyle=ink; ctx.font="10px system-ui";
    ctx.fillText(name.split(" ")[0], X(m.p)+8, Y(m.t)+3);
  });
  ctx.beginPath(); ctx.arc(X(cur.p),Y(cur.t),11,0,7);
  ctx.fillStyle=pointColor(cur.stability,cur.rLog); ctx.fill();
  ctx.lineWidth=2.5; ctx.strokeStyle=dark()?"#fff":"#0f172a"; ctx.stroke();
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
function update(){
  const err=$("err"); err.textContent="";
  let cents;
  try{
    cents = $("cents").value.split(/[,\s]+/).filter(s=>s!=="").map(Number);
    if(cents.length<2 || cents.some(isNaN)) throw 0;
  }catch(e){ err.textContent="セント列は2つ以上の数値をカンマ区切りで入れてください。"; return; }
  cents.sort((a,b)=>a-b);
  const freqs = fromCents(cents.map(c=>c-cents[0]));
  const m = metrics(freqs, $("inh").checked);
  current = {freqs, m};
  drawBars(m); drawMap(m); drawSpec(freqs);
}

const sel=$("preset");
EXAMPLES.forEach(([name],i)=>{
  const o=document.createElement("option"); o.value=i; o.textContent=name; sel.appendChild(o);
});
sel.onchange=()=>{
  const [,f,inh]=EXAMPLES[sel.value];
  $("cents").value=toCents(f).join(", ");
  $("ratios").value=""; $("inh").checked=inh; update();
};
$("cents").oninput=update;
$("inh").onchange=update;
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
  const t0=audio.currentTime, gain=audio.createGain();
  gain.gain.setValueAtTime(0,t0);
  gain.gain.linearRampToValueAtTime(0.5/current.freqs.length,t0+0.03);
  gain.gain.setValueAtTime(0.5/current.freqs.length,t0+1.6);
  gain.gain.linearRampToValueAtTime(0,t0+2.4);
  gain.connect(audio.destination);
  for(const f of current.freqs){
    const o=audio.createOscillator();
    o.type="sine"; o.frequency.value=F_BASE*f;
    o.connect(gain); o.start(t0); o.stop(t0+2.5);
  }
};
sel.value=1; sel.onchange();
