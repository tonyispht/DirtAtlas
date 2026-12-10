/* ---------------- DASH ---------------- */
/* Fullscreen speedometer ("Dash mode"). Loaded by MainActivity after index.html finishes loading, so it can use the
   page's globals: S, DEF, saveS, gps, startGPS, limitAt, hav, modal, nav, $, D2R. No libraries, fully offline. */
(function () {
  'use strict';
  if (window.__dashLoaded) return; window.__dashLoaded = true;
  const q = s => document.querySelector(s);
  const A = window.Android;

  /* ---------- settings (defaults merged into DEF and S) ---------- */
  const DD = {dashDay: false, dashTape: true, dashTiles: true, dashWarn: true, dashVoice: false, dashMax: 0, dashRot: 'auto'};
  Object.keys(DD).forEach(k => { if (!(k in DEF)) DEF[k] = DD[k]; if (!(k in S)) S[k] = DD[k]; });
  const MPH = 2.23694, KMH = 3.6;
  const imp = () => S.units === 'imperial';
  const kSpd = () => imp() ? MPH : KMH;
  const LIM = () => 1.609344;

  /* ---------- trip stats (persist in localStorage 'da_trip') ---------- */
  const T0 = () => ({dist: 0, maxV: 0, mov: 0, stop: 0, t0: Date.now()});
  let trip = T0();
  try { const j = JSON.parse(localStorage.getItem('da_trip') || 'null'); if (j && typeof j.dist === 'number') trip = Object.assign(T0(), j); } catch (e) {}
  let tripSaved = 0;
  function saveTrip(force) { const n = Date.now(); if (!force && n - tripSaved < 5000) return; tripSaved = n; try { localStorage.setItem('da_trip', JSON.stringify(trip)); } catch (e) {} }

  /* ---------- fix processing (runs on every GPS fix, Dash open or not) ---------- */
  let seen = null, prevFix = null;
  const GOOD_ACC = 25, MOVE_MS = 0.7, MAX_MS = 70;
  function onFix(g) {
    if (!g || g === seen) return; seen = g;
    const p = prevFix; prevFix = {lat: g.lat, lon: g.lon, t: g.t, acc: g.acc};
    if (!p) return;
    const dt = (g.t - p.t) / 1000; if (!(dt > 0) || dt > 30) return;
    if (!(g.acc <= GOOD_ACC)) return;
    const v = Number.isFinite(g.spd) ? Math.max(0, g.spd) : 0;
    const moving = v >= MOVE_MS;
    if (moving && v < MAX_MS) trip.maxV = Math.max(trip.maxV, v);
    if (moving) trip.mov += dt; else trip.stop += dt;
    if (moving && p.acc <= GOOD_ACC) {
      const d = hav(p.lat, p.lon, g.lat, g.lon), iv = d / dt;
      if (iv < MAX_MS && iv <= v * 2 + 10) trip.dist += d;
    }
    saveTrip();
  }
  /* hook the page's per-fix HUD update (called from startGPS on every fix) */
  const origHud = window.updHud;
  if (typeof origHud === 'function') window.updHud = function () { const r = origHud.apply(this, arguments); try { onFix(gps); } catch (e) {} return r; };

  /* ---------- state ---------- */
  let open = false, vis = true, raf = 0, lastT = 0, lastDom = 0, lastKeep = 0;
  let dispV = 0, dispHd = 0, hdSeen = false, lim = 0, limT = 0, overPrev = false, overSay = 0;
  let alt = null, altT = 0, altWatch = null;
  let cvG, cxG, cvT, cxT, sG = 0, wT = 0, hT = 0, dpr = 1, ro = null;
  let col = {};
  const els = {};

  /* ---------- CSS ---------- */
  const css = `
#dash{position:fixed;inset:0;z-index:60;display:none;flex-direction:column;color:var(--text);
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background:radial-gradient(120% 80% at 50% 38%,#241c13 0,#120f0b 70%),#120f0b;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none}
#dash:before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.55;
  background:repeating-linear-gradient(0deg,rgba(224,160,58,.05) 0 1px,transparent 1px 3px),
  linear-gradient(rgba(224,160,58,.05) 1px,transparent 1px) 0 0/48px 48px,linear-gradient(90deg,rgba(224,160,58,.05) 1px,transparent 1px) 0 0/48px 48px}
#dash.day{background:#fff;color:#000}#dash.day:before{display:none}
#dash>*{position:relative}
.dxBar{display:flex;align-items:center;gap:8px;padding:6px 10px 2px}
.dxBar .sp{flex:1;text-align:center;font-size:11px;font-weight:800;letter-spacing:.3em;color:var(--accent);opacity:.8}
#dash.day .dxBar .sp{color:#000}
#dash button.dxb{min-width:44px;height:44px;padding:0 10px;border-radius:12px;background:rgba(34,29,23,.8);border:1px solid var(--line);color:var(--text);font-size:13px;font-weight:700;letter-spacing:.04em}
#dash button.dxb.x{font-size:22px;width:48px}
#dash.day button.dxb{background:#fff;color:#000;border:2px solid #000}
.dxTape{height:54px;margin:0 10px;border-top:1px solid rgba(224,160,58,.35);border-bottom:1px solid rgba(224,160,58,.35);flex:none}
#dash.day .dxTape{border-color:#000}
.dxTape canvas{width:100%;height:100%;display:block}
.dxMain{flex:1;min-height:0;display:flex;flex-direction:column;padding:4px 10px 8px;gap:6px}
.dxG{flex:1 1 0;min-height:0;position:relative}
.dxG canvas{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.dxRead{position:absolute;left:0;right:0;top:50%;transform:translateY(-44%);text-align:center;pointer-events:none;line-height:1}
.dxRead b{display:block;font-size:calc(var(--g,300px)*.30);font-weight:800;font-variant-numeric:tabular-nums;font-feature-settings:"tnum";letter-spacing:-.02em;text-shadow:0 0 18px rgba(224,160,58,.45)}
.dxRead small{display:block;font-size:calc(var(--g,300px)*.055);letter-spacing:.3em;color:var(--muted);margin-top:2px;font-weight:700}
#dash.day .dxRead b{text-shadow:none}#dash.day .dxRead small{color:#000}
#dash.over .dxRead b{color:var(--danger);animation:dxp 1s ease-in-out infinite}
#dash.day.over .dxRead b{color:#c4000f}
#dash.nofix .dxRead b{opacity:.45}
@keyframes dxp{0%,100%{opacity:1}50%{opacity:.78}}
.dxLim{position:absolute;left:50%;top:calc(50% + var(--g,300px)*.33);transform:translateX(-50%);display:none;flex-direction:column;align-items:center;line-height:1;
  background:#fff;color:#111;border:3px solid #111;border-radius:8px;box-shadow:0 0 0 2px #fff;padding:3px 8px 4px;min-width:calc(var(--g,300px)*.15)}
.dxLim small{font-size:max(8px,calc(var(--g,300px)*.026));font-weight:800;letter-spacing:.02em;text-align:center}
.dxLim b{font-size:calc(var(--g,300px)*.085);font-weight:800;font-variant-numeric:tabular-nums}
#dash.day .dxLim{box-shadow:none}
.dxSt{position:absolute;left:50%;top:50%;transform:translate(-50%,calc(var(--g,300px)*.22));font-weight:800;letter-spacing:.14em;font-size:max(11px,calc(var(--g,300px)*.045));
  padding:3px 10px;border-radius:8px;border:2px solid var(--danger);color:var(--danger);display:none;background:rgba(0,0,0,.35);white-space:nowrap;animation:dxb 1.2s steps(2) infinite}
#dash.day .dxSt{background:#fff;border-color:#c4000f;color:#c4000f}
@keyframes dxb{50%{opacity:.35}}
.dxNav{display:none;align-items:center;gap:10px;padding:6px 10px;border:1px solid rgba(224,160,58,.35);border-radius:12px;background:rgba(34,29,23,.7);font-size:14px;flex:none}
.dxNav .ar{font-size:24px;width:30px;text-align:center}.dxNav .ds{font-weight:800;font-size:18px;white-space:nowrap}
.dxNav .tx{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dxNav .rm{font-size:12px;color:var(--muted);white-space:nowrap}
#dash.day .dxNav{background:#fff;border:2px solid #000}#dash.day .dxNav .rm{color:#000}
.dxSide{flex:none;display:flex;flex-direction:column;gap:6px;min-height:0;touch-action:pan-y}
.dxTiles{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.dxT{border:1px solid rgba(224,160,58,.35);border-radius:10px;background:rgba(34,29,23,.7);padding:5px 8px 6px;min-width:0;box-shadow:inset 0 0 12px rgba(224,160,58,.06)}
.dxT small{display:block;font-size:10px;letter-spacing:.14em;color:var(--muted);font-weight:700}
.dxT b{display:block;font-size:19px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:800;line-height:1.15}
.dxT .bars{display:inline-flex;gap:2px;align-items:flex-end;height:16px;margin-right:6px;vertical-align:-2px}
.dxT .bars i{width:4px;background:rgba(224,160,58,.25);border-radius:1px;display:block}.dxT .bars i.on{background:var(--accent)}
.dxT .bars.bad i.on{background:var(--danger)}
#dash.day .dxT{background:#fff;border:2px solid #000;box-shadow:none}#dash.day .dxT small{color:#000}
#dash.day .dxT .bars i{background:#ddd}#dash.day .dxT .bars i.on{background:#000}#dash.day .dxT .bars.bad i.on{background:#c4000f}
@media (max-height:700px) and (orientation:portrait){.dxT b{font-size:17px}.dxT{padding:3px 7px 4px}.dxTape{height:46px}}
@media (orientation:landscape){
  .dxMain{flex-direction:row;gap:10px}.dxG{flex:1.15 1 0}
  .dxSide{flex:1 1 0;overflow:auto;justify-content:center}.dxTiles{grid-template-columns:repeat(2,1fr)}
  .dxTape{height:40px}.dxT b{font-size:17px}.dxT{padding:3px 7px 4px}
  .dxBar{padding-top:2px}#dash button.dxb{height:38px}
}
`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ---------- DOM ---------- */
  const root = document.createElement('div'); root.id = 'dash'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Dash mode');
  root.innerHTML = `
<div class="dxBar"><button class="dxb x" id="dxX" aria-label="Close">✕</button><div class="sp">DASH</div>
<button class="dxb" id="dxRot" aria-label="Rotation lock">AUTO</button><button class="dxb" id="dxDay" aria-label="Daylight theme">☀</button><button class="dxb" id="dxRst" aria-label="Reset trip">TRIP ↺</button></div>
<div class="dxTape" id="dxTape"><canvas></canvas></div>
<div class="dxMain">
  <div class="dxG" id="dxG"><canvas></canvas><div class="dxRead"><b id="dxSpd">0</b><small id="dxU">MPH</small></div><div class="dxLim" id="dxLim"><small>SPEED<br>LIMIT</small><b>0</b></div><div class="dxSt" id="dxSt"></div></div>
  <div class="dxSide">
    <div class="dxNav" id="dxNav"><div class="ar" id="dxNa"></div><div class="ds" id="dxNd"></div><div class="tx" id="dxNt"></div><div class="rm" id="dxNr"></div></div>
    <div class="dxTiles" id="dxTiles">
      <div class="dxT"><small>ALTITUDE</small><b id="tAlt">--</b></div>
      <div class="dxT"><small>TRIP</small><b id="tDist">0</b></div>
      <div class="dxT"><small>MAX</small><b id="tMax">0</b></div>
      <div class="dxT"><small>AVG MOVING</small><b id="tAvg">0</b></div>
      <div class="dxT"><small>MOVING</small><b id="tMov">0:00</b></div>
      <div class="dxT"><small>STOPPED</small><b id="tStop">0:00</b></div>
      <div class="dxT"><small>CLOCK</small><b id="tClk">--</b></div>
      <div class="dxT" style="grid-column:span 2"><small>GPS</small><b><span class="bars" id="tBars"><i style="height:4px"></i><i style="height:8px"></i><i style="height:12px"></i><i style="height:16px"></i></span><span id="tAcc">--</span></b></div>
    </div>
  </div>
</div>`;
  document.body.appendChild(root);
  ['dxX', 'dxRot', 'dxDay', 'dxRst', 'dxSpd', 'dxU', 'dxLim', 'dxSt', 'dxNav', 'dxNa', 'dxNd', 'dxNt', 'dxNr', 'dxTiles', 'tAlt', 'tDist', 'tMax', 'tAvg', 'tMov', 'tStop', 'tClk', 'tBars', 'tAcc', 'dxG', 'dxTape'].forEach(id => els[id] = root.querySelector('#' + id));
  cvG = els.dxG.querySelector('canvas'); cxG = cvG.getContext('2d'); cvT = els.dxTape.querySelector('canvas'); cxT = cvT.getContext('2d');

  /* ---------- formatting ---------- */
  const pad = n => (n < 10 ? '0' : '') + n;
  function fmtHMS(s) { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? h + ':' + pad(m) + ':' + pad(x) : m + ':' + pad(x); }
  function fmtTrip(m) { const v = imp() ? m / 1609.344 : m / 1000; return (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v)) + (imp() ? ' mi' : ' km'); }
  const fmtV = ms => Math.round(ms * kSpd()) + (imp() ? ' mph' : ' km/h');
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const dirOf = h => DIRS[Math.round(((h % 360) + 360) % 360 / 45) % 8];

  /* ---------- GPS health ---------- */
  function health() {
    if (!gps) return {k: 'nofix', bars: 0, age: Infinity};
    const age = (Date.now() - gps.t) / 1000;
    if (age > 5) return {k: 'nofix', bars: 0, age};
    const a = gps.acc; const bars = a <= 5 ? 4 : a <= 10 ? 3 : a <= 20 ? 2 : a <= 30 ? 1 : 0;
    return {k: a > 30 ? 'weak' : 'ok', bars, age};
  }

  /* ---------- canvas sizing ---------- */
  function fit() {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    const r = els.dxG.getBoundingClientRect(); sG = Math.max(120, Math.floor(Math.min(r.width, r.height)));
    cvG.style.width = cvG.style.height = sG + 'px'; cvG.width = cvG.height = Math.round(sG * dpr);
    root.style.setProperty('--g', sG + 'px');
    const t = els.dxTape.getBoundingClientRect(); wT = Math.max(100, Math.floor(t.width)); hT = Math.max(30, Math.floor(t.height));
    cvT.width = Math.round(wT * dpr); cvT.height = Math.round(hT * dpr);
  }
  function colors() {
    const day = !!S.dashDay, cs = getComputedStyle(document.documentElement);
    const acc = (cs.getPropertyValue('--accent') || '#e0a03a').trim(), dng = (cs.getPropertyValue('--danger') || '#e5533d').trim();
    col = day ? {day, fill: '#000', over: '#c4000f', dim: 'rgba(0,0,0,.13)', txt: '#000', mut: '#000', glow: 0, needle: '#000', line: '#000'}
              : {day, fill: acc, over: dng, dim: 'rgba(224,160,58,.14)', txt: '#f0e7d8', mut: '#a99b86', glow: 1, needle: '#fff', line: 'rgba(224,160,58,.45)'};
  }

  /* ---------- gauge ---------- */
  const A0 = Math.PI * 5 / 6, SW = Math.PI * 4 / 3; // start at 150deg, sweep 240deg (clockwise)
  function niceStep(m) { return m <= 30 ? 5 : m <= 120 ? 10 : m <= 240 ? 20 : 40; }
  function scaleMax(v) {
    const base = S.dashMax > 0 ? S.dashMax * kSpd() / MPH : (S.maxMph || 55) * kSpd() / MPH; // S.maxMph is mph; convert for metric
    const step = niceStep(base); return {step, max: Math.max(Math.ceil(base / step), Math.ceil(v / step)) * step};
  }
  function drawGauge(v, over) {
    const c = cxG, s = sG * dpr; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, s, s);
    const {step, max} = scaleMax(v), seg = step / 5, n = Math.round(max / seg), ang = SW / n;
    const cx = s / 2, cy = s / 2, R = s * 0.46, th = s * 0.075, rm = R - th / 2;
    const fillCol = over && S.dashWarn ? col.over : col.fill, f = Math.min(max, Math.max(0, v)) / seg;
    c.lineCap = 'butt';
    // dim segments
    c.lineWidth = th; c.strokeStyle = col.dim; c.beginPath();
    for (let i = 0; i < n; i++) { const a = A0 + i * ang; c.moveTo(cx + rm * Math.cos(a + ang * .1), cy + rm * Math.sin(a + ang * .1)); c.arc(cx, cy, rm, a + ang * .1, a + ang * .9); }
    c.stroke();
    // lit segments (one path, one glow pass)
    const full = Math.floor(f), part = f - full;
    c.strokeStyle = fillCol; c.shadowColor = fillCol; c.shadowBlur = col.glow ? s * 0.035 : 0; c.beginPath();
    for (let i = 0; i < Math.min(n, full); i++) { const a = A0 + i * ang; c.moveTo(cx + rm * Math.cos(a + ang * .1), cy + rm * Math.sin(a + ang * .1)); c.arc(cx, cy, rm, a + ang * .1, a + ang * .9); }
    c.stroke();
    if (part > 0.02 && full < n) { const a = A0 + full * ang; c.globalAlpha = part; c.beginPath(); c.arc(cx, cy, rm, a + ang * .1, a + ang * .9); c.stroke(); c.globalAlpha = 1; }
    c.shadowBlur = 0;
    // thin outer + inner rings
    c.strokeStyle = col.line; c.lineWidth = Math.max(1, dpr); c.beginPath(); c.arc(cx, cy, R + s * 0.012, A0, A0 + SW); c.stroke();
    c.beginPath(); c.arc(cx, cy, R - th - s * 0.1, A0, A0 + SW); c.stroke();
    // labels + major ticks
    c.fillStyle = col.mut; c.font = '600 ' + Math.round(s * 0.036) + 'px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const per = max / step; const skip = per > 12 ? 2 : 1;
    for (let i = 0; i <= per; i += skip) {
      const a = A0 + SW * (i * step / max), rl = R - th - s * 0.045;
      c.strokeStyle = col.line; c.lineWidth = Math.max(1, dpr); c.beginPath(); c.moveTo(cx + (R - th - s * 0.012) * Math.cos(a), cy + (R - th - s * 0.012) * Math.sin(a)); c.lineTo(cx + (R - th - s * 0.03) * Math.cos(a), cy + (R - th - s * 0.03) * Math.sin(a)); c.stroke();
      c.fillText(String(i * step), cx + rl * Math.cos(a), cy + rl * Math.sin(a));
    }
    // needle / leading edge
    const an = A0 + SW * Math.min(1, v / max), r0 = R - th - s * 0.02, r1 = R + s * 0.02;
    c.strokeStyle = col.needle; c.lineWidth = Math.max(2, s * 0.008); c.shadowColor = fillCol; c.shadowBlur = col.glow ? s * 0.02 : 0; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx + r0 * Math.cos(an), cy + r0 * Math.sin(an)); c.lineTo(cx + r1 * Math.cos(an), cy + r1 * Math.sin(an)); c.stroke(); c.shadowBlur = 0;
  }

  /* ---------- heading tape ---------- */
  function drawTape(hd, valid) {
    const c = cxT, W = wT, H = hT; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const span = W < 420 ? 100 : 140, ppd = W / span, mid = W / 2, base = H - 6;
    c.globalAlpha = valid ? 1 : 0.35; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    const d0 = Math.floor((hd - span / 2) / 5) * 5;
    for (let d = d0; d <= hd + span / 2 + 5; d += 5) {
      const x = mid + (d - hd) * ppd, dd = ((d % 360) + 360) % 360, M = dd % 45 === 0, m15 = dd % 15 === 0;
      c.strokeStyle = M ? col.fill : col.txt; c.lineWidth = M ? 2 : 1;
      c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - (M ? 16 : m15 ? 11 : 6)); c.stroke();
      if (M) { c.fillStyle = col.fill; c.font = '800 ' + Math.round(H * 0.34) + 'px system-ui,sans-serif'; c.fillText(dirOf(dd), x, base - 20); }
      else if (m15 && ppd > 2.4) { c.fillStyle = col.mut; c.font = '600 ' + Math.round(H * 0.2) + 'px system-ui,sans-serif'; c.fillText(String(dd).padStart(3, '0'), x, base - 14); }
    }
    c.globalAlpha = 1;
    const t = valid ? Math.round(((hd % 360) + 360) % 360) % 360 : null, txt = t == null ? '---' : String(t).padStart(3, '0') + '° ' + dirOf(t);
    c.font = '800 ' + Math.round(H * 0.3) + 'px system-ui,sans-serif'; const tw = c.measureText(txt).width + 14;
    c.fillStyle = col.day ? '#fff' : '#120f0b'; c.fillRect(mid - tw / 2, 1, tw, Math.round(H * 0.38)); c.strokeStyle = col.fill; c.lineWidth = 1.5; c.strokeRect(mid - tw / 2, 1, tw, Math.round(H * 0.38));
    c.fillStyle = col.txt; c.textBaseline = 'middle'; c.fillText(txt, mid, 1 + Math.round(H * 0.19));
    c.fillStyle = col.fill; c.beginPath(); c.moveTo(mid, base + 2); c.lineTo(mid - 5, base + 7); c.lineTo(mid + 5, base + 7); c.closePath(); c.fill();
  }

  /* ---------- per-frame update ---------- */
  function limDisp() { return lim ? Math.round(imp() ? lim : lim * LIM() / 5) * (imp() ? 1 : 5) : 0; }
  function frame(ts) {
    raf = 0; if (!open || !vis) return;
    raf = requestAnimationFrame(frame);
    if (ts - lastT < 30) return; const dt = Math.min(0.25, (ts - (lastT || ts - 33)) / 1000); lastT = ts;
    const h = health(), now = Date.now();
    // speed: smoothed gauge value (units/h), honest rounded digits
    let raw = 0; if (gps && h.k !== 'nofix' && Number.isFinite(gps.spd)) raw = Math.max(0, gps.spd * kSpd());
    const tgt = raw < 1.5 ? 0 : raw; dispV += (tgt - dispV) * (1 - Math.exp(-dt / 0.35)); if (Math.abs(tgt - dispV) < 0.02) dispV = tgt;
    const lv = limDisp(), over = !!lv && raw > lv + (imp() ? 5 : 8) && h.k !== 'nofix';
    root.classList.toggle('over', over && !!S.dashWarn); root.classList.toggle('nofix', h.k === 'nofix');
    const digits = h.k === 'nofix' ? '--' : String(Math.round(tgt)); if (els.dxSpd.textContent !== digits) els.dxSpd.textContent = digits;
    // heading
    let valid = false; if (gps && h.k !== 'nofix' && gps.hd != null && !isNaN(gps.hd)) { valid = true; if (!hdSeen) { dispHd = gps.hd; hdSeen = true; } else { const d = ((gps.hd - dispHd + 540) % 360) - 180; dispHd = (dispHd + d * (1 - Math.exp(-dt / 0.25)) + 360) % 360; } }
    drawGauge(dispV, over); if (S.dashTape) drawTape(hdSeen ? dispHd : 0, valid && hdSeen);
    // overspeed voice (opt-in), 20 s cooldown
    if (over && !overPrev && S.dashWarn && S.dashVoice && A && A.speak && now - overSay > 20000) { overSay = now; A.speak('Over the limit'); }
    overPrev = over;
    if (now - lastDom > 250) { lastDom = now; slow(h, lv); }
    if (now - lastKeep > 5000) { lastKeep = now; if (A && A.keepScreenOn) A.keepScreenOn(true); } // nav's stopNav() clears it; re-assert
  }
  function slow(h, lv) {
    els.dxU.textContent = imp() ? 'MPH' : 'KM/H';
    const b = els.dxLim; b.style.display = lv ? 'flex' : 'none'; if (lv) b.querySelector('b').textContent = lv;
    const s = els.dxSt; s.style.display = h.k === 'ok' ? 'none' : 'block'; s.textContent = h.k === 'nofix' ? 'NO FIX' : 'WEAK GPS';
    if (S.dashTiles) {
      els.tAlt.textContent = alt == null || Date.now() - altT > 15000 ? '--' : imp() ? Math.round(alt * 3.28084).toLocaleString() + ' ft' : Math.round(alt).toLocaleString() + ' m';
      els.tDist.textContent = fmtTrip(trip.dist); els.tMax.textContent = fmtV(trip.maxV);
      els.tAvg.textContent = trip.mov > 5 ? fmtV(trip.dist / trip.mov) : '0' + (imp() ? ' mph' : ' km/h');
      els.tMov.textContent = fmtHMS(trip.mov); els.tStop.textContent = fmtHMS(trip.stop);
      els.tClk.textContent = new Date().toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
      els.tBars.classList.toggle('bad', h.k !== 'ok'); els.tBars.querySelectorAll('i').forEach((i, k) => i.classList.toggle('on', k < h.bars));
      els.tAcc.textContent = h.k === 'nofix' ? 'NO FIX' : '±' + (imp() ? Math.round(gps.acc * 3.28084) + ' ft' : Math.round(gps.acc) + ' m');
    }
    // route: mirror what the nav banner already computed (no routing logic duplicated)
    const on = !!(nav && nav.on && typeof route !== 'undefined' && route);
    els.dxNav.style.display = on ? 'flex' : 'none';
    if (on) { els.dxNa.textContent = q('#navArrow').textContent; els.dxNd.textContent = q('#navDist').textContent; els.dxNt.textContent = q('#navInstr').textContent; els.dxNr.textContent = q('#navRemain').textContent; }
    // speed limit lookup (existing helper), only while Dash is open
    if (gps && Date.now() - limT > 2500) { limT = Date.now(); limitAt(gps.lat, gps.lon).then(m => { lim = m || 0; }).catch(() => {}); }
  }

  /* ---------- open / close ---------- */
  function applyLayout() {
    root.classList.toggle('day', !!S.dashDay);
    els.dxTape.style.display = S.dashTape ? '' : 'none'; els.dxTiles.style.display = S.dashTiles ? '' : 'none';
    els.dxRot.textContent = S.dashRot === 'portrait' ? 'PORT' : S.dashRot === 'landscape' ? 'LAND' : 'AUTO';
    els.dxDay.textContent = S.dashDay ? '☾' : '☀'; colors();
    if (open) { fit(); lastDom = 0; }
  }
  function altStart() {
    if (altWatch != null || !navigator.geolocation) return;
    try { altWatch = navigator.geolocation.watchPosition(p => { const a = p.coords.altitude; alt = (a == null || isNaN(a)) ? null : a; altT = Date.now(); if (gps) gps.alt = alt; }, () => {}, {enableHighAccuracy: true, maximumAge: 2000, timeout: 30000}); } catch (e) {}
  }
  function altStop() { if (altWatch != null) { try { navigator.geolocation.clearWatch(altWatch); } catch (e) {} altWatch = null; } }
  function engage() { // screen on + immersive + loop (only while visible)
    if (A) { if (A.keepScreenOn) A.keepScreenOn(true); if (A.immersive) A.immersive(true); if (A.orientation) A.orientation(S.dashRot || 'auto'); }
    startGPS(); altStart(); lastKeep = Date.now();
    if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); }
  }
  function release() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    altStop();
    if (A) { if (A.keepScreenOn) A.keepScreenOn(!!(nav && nav.on)); if (A.immersive) A.immersive(false); if (A.orientation) A.orientation('auto'); }
  }
  function openDash() {
    if (open) return; open = true; vis = document.visibilityState !== 'hidden'; dispV = 0; hdSeen = false; overPrev = false; lim = 0; limT = 0;
    root.style.display = 'flex'; applyLayout(); fit(); if (vis) engage(); slow(health(), limDisp());
  }
  function closeDash() {
    if (!open) return; open = false; root.style.display = 'none'; release(); saveTrip(true);
  }
  /* back button: MainActivity.onBackPressed asks this first; true = handled (don't exit/go back) */
  window.dashBack = function () { if (!open) return false; closeDash(); return true; };
  window.openDash = openDash; window.closeDash = closeDash;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { saveTrip(true); if (open) { vis = false; release(); } }
    else if (open) { vis = true; engage(); }
  });
  window.addEventListener('pagehide', () => saveTrip(true));
  window.addEventListener('resize', () => { if (open) setTimeout(fit, 60); });
  if (window.ResizeObserver) { ro = new ResizeObserver(() => { if (open) fit(); }); ro.observe(els.dxG); ro.observe(els.dxTape); }

  /* ---------- controls ---------- */
  els.dxX.onclick = closeDash;
  els.dxDay.onclick = () => { S.dashDay = !S.dashDay; saveS(); syncSettings(); applyLayout(); };
  els.dxRot.onclick = () => { S.dashRot = S.dashRot === 'auto' ? 'portrait' : S.dashRot === 'portrait' ? 'landscape' : 'auto'; saveS(); applyLayout(); if (A && A.orientation) A.orientation(S.dashRot); };
  els.dxRst.onclick = async () => {
    const ok = await modal('<h2>Reset trip?</h2><p class="small">Trip distance, max speed, average and moving/stopped times will be cleared.</p>', [['Cancel', false], ['Reset trip', true, 'primary']]);
    if (ok) { trip = T0(); saveTrip(true); lastDom = 0; }
  };
  // swipe down to close (long, mostly vertical, ignores taps on buttons)
  let sw = null;
  root.addEventListener('touchstart', e => { if (e.touches.length !== 1 || e.target.closest('button')) { sw = null; return; } const t = e.touches[0]; sw = {x: t.clientX, y: t.clientY, t: Date.now()}; }, {passive: true});
  root.addEventListener('touchend', e => { if (!sw) return; const t = e.changedTouches[0], dy = t.clientY - sw.y, dx = Math.abs(t.clientX - sw.x); if (dy > 140 && dy > dx * 2 && Date.now() - sw.t < 900) closeDash(); sw = null; }, {passive: true});
  root.addEventListener('touchcancel', () => { sw = null; }, {passive: true});

  /* ---------- entry points: FAB + tapping the small speed HUD ---------- */
  const fabs = q('#fabs');
  if (fabs) { const b = document.createElement('button'); b.id = 'fDash'; b.title = 'Dash mode'; b.setAttribute('aria-label', 'Dash mode'); b.textContent = '◔'; b.onclick = openDash; fabs.appendChild(b); }
  const hs = q('#hudSpd'); if (hs) { hs.style.pointerEvents = 'auto'; hs.addEventListener('click', openDash); }

  /* ---------- settings section ---------- */
  const pane = q('#pane-settings'), anchor = q('#hLim') && q('#hLim').closest('details');
  const det = document.createElement('details'); det.className = 'acc';
  det.innerHTML = `<summary>🏁 Dash mode</summary>
<label class="tog"><span>Daylight theme (black on white, no glow)</span><input type="checkbox" id="dDay"></label>
<label class="tog"><span>Show heading tape</span><input type="checkbox" id="dTape"></label>
<label class="tog"><span>Show stat tiles</span><input type="checkbox" id="dTiles"></label>
<label class="tog"><span>Overspeed warning (red + pulse)</span><input type="checkbox" id="dWarn"></label>
<label class="tog"><span>Voice warning when over the limit</span><input type="checkbox" id="dVoice"></label>
<div class="set"><label>Gauge max override (<span class="spdU">mph</span>, 0 = automatic)</label><input type="number" id="dMax" min="0" max="400" step="1"></div>
<div class="row" style="margin:6px 0 2px"><button id="dOpen" class="primary" style="width:100%">Open Dash mode</button></div>`;
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(det, anchor.nextSibling); else if (pane) pane.appendChild(det);
  det.querySelector('summary').addEventListener('click', () => { if (!det.open) document.querySelectorAll('#pane-settings details').forEach(x => { if (x !== det) x.open = false; }); });
  const chk = [['#dDay', 'dashDay'], ['#dTape', 'dashTape'], ['#dTiles', 'dashTiles'], ['#dWarn', 'dashWarn'], ['#dVoice', 'dashVoice']];
  function syncSettings() {
    chk.forEach(([id, k]) => { const el = det.querySelector(id); if (el) el.checked = !!S[k]; });
    const m = det.querySelector('#dMax'); m.value = S.dashMax > 0 ? Math.round(imp() ? S.dashMax : S.dashMax * LIM()) : 0;
    det.querySelectorAll('.spdU').forEach(e => e.textContent = imp() ? 'mph' : 'km/h');
  }
  chk.forEach(([id, k]) => det.querySelector(id).addEventListener('change', e => { S[k] = e.target.checked; saveS(); applyLayout(); }));
  det.querySelector('#dMax').addEventListener('change', e => { const v = +e.target.value; S.dashMax = v > 0 ? (imp() ? v : v / LIM()) : 0; saveS(); syncSettings(); });
  det.querySelector('#dOpen').onclick = () => { openDash(); };
  const su = q('#sUnits'); if (su) su.addEventListener('input', () => setTimeout(() => { syncSettings(); lastDom = 0; }, 0));
  syncSettings(); applyLayout();
  if (S.hudSpd || S.hudLim) { /* page already starts GPS for the HUD */ }
})();
