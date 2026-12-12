/* ---------------- TRIPS ---------------- */
/* Route tracking: record custom trips, GPX import/export, follow a saved track.
   Loaded after the main script in index.html, so it shares that script's globals. No libraries, works offline. */
(function () {
  'use strict';
  const native = !!(window.Android && Android.trackStart);
  const MAX_ACC = 35;            // metres: worse fixes are ignored
  const GAP_S = 180, GAP_M = 300; // a hole this big starts a new segment instead of drawing a straight line

  let trips = [];                 // saved trips, newest first
  let rec = null;                 // the recording in progress: {state:'rec'|'paused', trip, offset, stats}
  const shown = new Set();        // ids of saved trips drawn on the map
  let dirty = false, savedAt = 0, timer = null, wake = null, lastGpsT = 0;

  /* A trip is {id, name, created, segs: [[[lat, lon, ele|null, ms|null], ...], ...], wpts: [{lat, lon, name}]} */

  /* ---------- stats ---------- */
  const newStats = () => ({dist: 0, moving: 0, gain: 0, maxV: 0, ref: null, first: null, last: null, n: 0});
  function addStat(s, p, prev) {
    s.n++;
    if (p[3] != null) { if (s.first == null) s.first = p[3]; s.last = p[3]; }
    if (p[2] != null) { // 8 m of hysteresis so GPS altitude noise doesn't count as climbing
      if (s.ref == null) s.ref = p[2];
      else if (p[2] - s.ref > 8) { s.gain += p[2] - s.ref; s.ref = p[2]; }
      else if (s.ref - p[2] > 8) s.ref = p[2];
    }
    if (!prev) return;
    const d = hav(prev[0], prev[1], p[0], p[1]); s.dist += d;
    if (p[3] != null && prev[3] != null) {
      const dt = (p[3] - prev[3]) / 1000;
      if (dt > 0 && d / dt >= 0.5) { s.moving += dt; if (dt >= 1 && d / dt < 70) s.maxV = Math.max(s.maxV, d / dt); }
    }
  }
  function statsOf(trip) { const s = newStats(); for (const seg of trip.segs) seg.forEach((p, i) => addStat(s, p, i ? seg[i - 1] : null)); return s; }
  const elapsed = s => s.first != null && s.last != null ? (s.last - s.first) / 1000 : 0;
  const fmtEle = m => S.units === 'imperial' ? Math.round(m * 3.28084).toLocaleString() + ' ft' : Math.round(m).toLocaleString() + ' m';
  const fmtSpd = v => Math.round(v * (S.units === 'imperial' ? 2.23694 : 3.6)) + (S.units === 'imperial' ? ' mph' : ' km/h');

  /* ---------- storage ---------- */
  const put = (val, key) => txp('trips', 'readwrite', tx => tx.objectStore('trips').put(val, key));
  const del = key => txp('trips', 'readwrite', tx => tx.objectStore('trips').delete(key));
  async function saveActive(force) {
    if (!db || !rec || (!force && (!dirty || Date.now() - savedAt < 10000))) return;
    dirty = false; savedAt = Date.now();
    try { await put(rec, 'active'); } catch (e) { toast('Could not save the recording: ' + (e && e.message || e)); }
  }

  /* ---------- recording ---------- */
  function addFix(lat, lon, acc, ele, t) {
    if (!rec || rec.state !== 'rec' || !(acc <= MAX_ACC)) return;
    let seg = rec.trip.segs[rec.trip.segs.length - 1];
    const prev = seg[seg.length - 1];
    if (prev) {
      const d = hav(prev[0], prev[1], lat, lon), dt = (t - prev[3]) / 1000;
      if (!(dt > 0) || d < Math.max(5, Math.min(acc, 20) * 0.6) || d / dt > 100) return;
      if (dt > GAP_S && d > GAP_M) { seg = []; rec.trip.segs.push(seg); }
    }
    const p = [+lat.toFixed(6), +lon.toFixed(6), ele == null || !isFinite(ele) ? null : +ele.toFixed(1), t];
    addStat(rec.stats, p, seg.length ? seg[seg.length - 1] : null);
    seg.push(p); dirty = true;
  }
  /* Android: TrackService keeps logging fixes with the screen off; read whatever is new */
  function pull() {
    if (!native || !rec) return;
    for (let i = 0; i < 100; i++) {
      const chunk = Android.trackRead(rec.offset); if (!chunk) break;
      rec.offset += chunk.length;
      for (const line of chunk.split('\n')) {
        const f = line.split(','); if (f.length < 5) continue;
        addFix(+f[1], +f[2], +f[3], f[4] === '' ? null : +f[4], +f[0]);
      }
      dirty = true;
    }
  }
  /* Browser: use the page's GPS watch */
  hooks.gps.push(g => {
    if (native || !rec || rec.state !== 'rec' || g.t === lastGpsT) return;
    lastGpsT = g.t; addFix(g.lat, g.lon, g.acc, g.alt, g.t); paint();
  });
  function holdScreen(on) {
    if (native) return;
    if (on && navigator.wakeLock && !wake) navigator.wakeLock.request('screen').then(l => { wake = l; l.addEventListener('release', () => { wake = null; }); }).catch(() => {});
    else if (!on && wake) { wake.release().catch(() => {}); wake = null; }
  }
  function tick() { pull(); saveActive(); paint(); requestRender(); }
  function run(on) { clearInterval(timer); timer = on ? setInterval(tick, 2000) : null; holdScreen(on); }

  function engage(reset) {
    if (native) {
      if (Android.trackStart(reset) !== 'ok') { toast('Allow location access, then tap the button again', 4000); return false; }
    } else {
      if (!navigator.geolocation) { toast('This browser has no GPS access'); return false; }
      toast('Keep this page open with the screen on while recording', 4000);
    }
    startGPS(); return true;
  }
  function start() {
    if (rec) { openTab('trips'); return; }
    if (!db) { toast('Storage is unavailable, so trips cannot be saved'); return; }
    if (!engage(true)) return;
    rec = {state: 'rec', offset: 0, stats: newStats(), trip: {id: 't' + Date.now(), name: '', created: Date.now(), segs: [[]], wpts: []}};
    run(true); saveActive(true); render();
  }
  function pause() {
    if (!rec || rec.state !== 'rec') return;
    if (native) Android.trackStop();
    pull(); rec.state = 'paused'; run(false); saveActive(true); render();
  }
  function resume() {
    if (!rec || rec.state !== 'paused' || !engage(false)) return;
    pull(); // skip anything logged before the pause
    if (rec.trip.segs[rec.trip.segs.length - 1].length) rec.trip.segs.push([]);
    rec.state = 'rec'; run(true); saveActive(true); render();
  }
  async function discard() {
    if (!rec) return;
    if (!(await modal('<h2>Discard this recording?</h2><p class="small">The recorded track will be deleted.</p>', [['Keep', false], ['Discard', true, 'danger']]))) return;
    if (native) Android.trackStop();
    rec = null; run(false); await del('active'); render();
  }
  async function finish() {
    if (!rec) return;
    pull();
    const def = 'Trip ' + new Date(rec.trip.created).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
    if (rec.stats.n < 2) { toast('No movement recorded yet'); return; }
    const ok = await modal(`<h2>Save trip</h2><p class="small muted">${fmtDist(rec.stats.dist)} recorded</p><input type="text" id="tripName" maxlength="80" value="${esc(def)}">`, [['Save', true, 'primary'], ['Keep recording', false]]);
    if (!ok || !rec) return;
    if (native) Android.trackStop();
    pull();
    const t = rec.trip; t.name = $('#tripName').value.trim() || def; t.segs = t.segs.filter(s => s.length);
    try { await put(t, t.id); await del('active'); } catch (e) { toast('Save failed: ' + (e && e.message || e)); return; }
    rec = null; run(false); trips.unshift(t); shown.add(t.id); render(); toast('Trip saved');
  }

  /* ---------- GPX ---------- */
  function toGpx(list) {
    const wpts = [], trks = [];
    for (const t of list) {
      for (const w of t.wpts || []) wpts.push(`<wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${esc(w.name || '')}</name></wpt>`);
      const segs = t.segs.filter(s => s.length).map(s => '<trkseg>\n' + s.map(p => `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}${p[3] != null ? `<time>${new Date(p[3]).toISOString()}</time>` : ''}</trkpt>`).join('\n') + '\n</trkseg>');
      trks.push(`<trk><name>${esc(t.name)}</name>\n${segs.join('\n')}\n</trk>`);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Dirt Atlas" xmlns="http://www.topografix.com/GPX/1/1"><metadata><time>${new Date().toISOString()}</time></metadata>\n${wpts.concat(trks).join('\n')}\n</gpx>`;
  }
  const fileName = s => (s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'trip') + '.gpx';
  const exportGpx = (list, name) => download(new Blob([toGpx(list)], {type: 'application/gpx+xml'}), fileName(name));

  /* One saved trip per <trk> or <rte>; file waypoints go with the first */
  function parseGpx(text, fallback) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('That file is not valid GPX');
    const all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];
    const child = (el, tag) => [...el.children].find(c => c.localName === tag);
    const txt = (el, tag) => { const c = child(el, tag); return c ? c.textContent.trim() : ''; };
    const coord = el => { const a = el.getAttribute('lat'), o = el.getAttribute('lon'), lat = +a, lon = +o; return a && o && Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lat, lon] : null; };
    const pt = el => { const c = coord(el); if (!c) return null; const e = txt(el, 'ele'), t = Date.parse(txt(el, 'time')); return [c[0], c[1], e !== '' && isFinite(+e) ? +e : null, isFinite(t) ? t : null]; };
    const out = [];
    const make = (el, segs) => {
      segs = segs.map(s => s.map(pt).filter(Boolean)).filter(s => s.length);
      if (segs.reduce((n, s) => n + s.length, 0) < 2) return;
      const first = segs[0].find(p => p[3] != null);
      out.push({id: 't' + Date.now() + '-' + out.length, name: (txt(el, 'name') || fallback).slice(0, 80), created: first ? first[3] : Date.now(), segs, wpts: []});
    };
    for (const trk of all(doc, 'trk')) make(trk, all(trk, 'trkseg').map(s => all(s, 'trkpt')));
    for (const rte of all(doc, 'rte')) make(rte, [all(rte, 'rtept')]);
    if (!out.length) throw new Error('No track or route found in that file');
    for (const w of all(doc, 'wpt')) { const c = coord(w); if (c) out[0].wpts.push({lat: c[0], lon: c[1], name: txt(w, 'name').slice(0, 80)}); }
    return out;
  }
  async function importFile(f) {
    try {
      if (!db) throw new Error('Storage is unavailable');
      if (f.size > 25e6) throw new Error('File is larger than 25 MB');
      const list = parseGpx(await f.text(), f.name.replace(/\.[^.]*$/, ''));
      for (const t of list) { await put(t, t.id); trips.unshift(t); shown.add(t.id); }
      render(); fit(list); toast(`Imported ${list.length} trip${list.length > 1 ? 's' : ''}`);
    } catch (e) { await modal(`<h2>Import failed</h2><p class="small">${esc(e.message || e)}</p>`); }
  }

  /* ---------- map ---------- */
  function fit(list) {
    let s = 90, n = -90, w = 180, e = -180;
    for (const t of list) for (const seg of t.segs) for (const [la, lo] of seg) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
    if (s > n) return;
    setFollow(false); collapseSheet(); fitBounds(s, w, n, e);
  }
  function line(seg) {
    let lx = -1e9, ly = -1e9; ctx.beginPath();
    seg.forEach((p, i) => {
      const [x, y] = toScr(lon2x(p[1]), lat2y(p[0]));
      if (i && i < seg.length - 1 && Math.abs(x - lx) + Math.abs(y - ly) < 2) return;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); lx = x; ly = y;
    });
    ctx.stroke();
  }
  function paintTrip(t, color) {
    ctx.setLineDash([]); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const seg of t.segs) { if (!seg.length) continue; ctx.strokeStyle = '#0d0b08'; ctx.lineWidth = 6; line(seg); ctx.strokeStyle = color; ctx.lineWidth = 3.5; line(seg); }
    for (const w of t.wpts || []) { const [x, y] = toScr(lon2x(w.lon), lat2y(w.lat)); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); if (view.z >= 12 && w.name) { ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.fillStyle = '#f0e7d8'; ctx.fillText(w.name, x + 8, y); } }
  }
  hooks.drawUnder.push(() => {
    for (const t of trips) if (shown.has(t.id)) paintTrip(t, '#b98cff');
    if (rec) paintTrip(rec.trip, '#ff5fa2');
  });

  /* ---------- follow a saved track with the navigation banner ---------- */
  function follow(t, reverse) {
    const geom = []; for (const seg of t.segs) for (const p of seg) geom.push([p[0], p[1]]);
    if (geom.length < 2) return;
    if (reverse) geom.reverse();
    const cum = new Float64Array(geom.length);
    for (let i = 1; i < geom.length; i++) cum[i] = cum[i - 1] + hav(geom[i - 1][0], geom[i - 1][1], geom[i][0], geom[i][1]);
    const total = cum[geom.length - 1], end = geom.length - 1;
    if (nav.on) stopNav();
    route = {track: true, name: t.name, geom, cum, total, time: total / speedMps(6, 0), dirtLen: total, pavedLen: 0, unknownLen: 0,
      runs: [{id: 'track', name: t.name, cls: 6, f: 0, surf: '', cat: 'track', start: 0, end, len: total}],
      steps: [{ico: '⬆', text: `Follow ${t.name}`, at: 0, idx: 0, len: total, cat: 'track'}, {ico: '🏁', text: 'Arrive at end of track', at: total, idx: end, len: 0, cat: 'end'}],
      points: [{lat: geom[0][0], lon: geom[0][1], label: 'Start'}, {lat: geom[end][0], lon: geom[end][1], label: 'End'}]};
    shown.delete(t.id); render(); renderRoute(); openTab('route'); fitRoute();
  }

  /* ---------- UI ---------- */
  const chip = $('#recChip');
  function statsHtml(s) {
    const cell = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
    return `<div class="stats">${cell(fmtDist(s.dist), 'Distance')}${cell(fmtTime(s.moving), 'Moving')}${cell(fmtTime(elapsed(s)), 'Elapsed')}${cell(fmtEle(s.gain), 'Climb')}${cell(fmtSpd(s.moving > 5 ? s.dist / s.moving : 0), 'Avg')}${cell(fmtSpd(s.maxV), 'Max')}</div>`;
  }
  function paint() {
    chip.style.display = rec ? 'block' : 'none';
    $('#fRec').classList.toggle('on', !!rec);
    if (!rec) return;
    chip.textContent = `${rec.state === 'rec' ? '● REC' : '❚❚ PAUSED'} · ${fmtDist(rec.stats.dist)}`;
    chip.classList.toggle('paused', rec.state !== 'rec');
    const el = $('#recStats'); if (el && $('#pane-trips').classList.contains('on')) el.innerHTML = statsHtml(rec.stats);
  }
  function button(parent, label, fn, cls) { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; parent.appendChild(b); return b; }
  async function tripMenu(t) {
    const s = statsOf(t);
    const v = await modal(`<h2>${esc(t.name)}</h2><p class="small muted">${new Date(t.created).toLocaleString()}</p>${statsHtml(s)}`,
      [['▶ Follow', 'follow', 'primary'], ['◀ Follow reversed', 'rev'], ['Export GPX', 'gpx'], ['Rename', 'name'], ['Delete', 'del', 'danger'], ['Close', null]]);
    if (v === 'follow' || v === 'rev') follow(t, v === 'rev');
    else if (v === 'gpx') exportGpx([t], t.name);
    else if (v === 'name') {
      if (!(await modal(`<h2>Rename trip</h2><input type="text" id="tripName" maxlength="80" value="${esc(t.name)}">`, [['Save', true, 'primary'], ['Cancel', false]]))) return;
      const n = $('#tripName').value.trim(); if (n) { t.name = n; await put(t, t.id); render(); }
    } else if (v === 'del') {
      if (!(await modal(`<h2>Delete ${esc(t.name)}?</h2><p class="small">This cannot be undone. Export it first if you want a copy.</p>`, [['Cancel', false], ['Delete', true, 'danger']]))) return;
      await del(t.id); trips = trips.filter(x => x !== t); shown.delete(t.id); render(); requestRender();
    }
  }
  function render() {
    const el = $('#recCard'); el.innerHTML = '';
    if (!rec) button(el, '⏺ Start recording', start, 'primary');
    else {
      const card = document.createElement('div'); card.className = 'card';
      card.innerHTML = '<div id="recStats"></div><div class="row" style="margin-bottom:0"></div>';
      const row = card.querySelector('.row');
      if (rec.state === 'rec') button(row, '❚❚ Pause', pause); else button(row, '● Resume', resume, 'primary');
      button(row, '✔ Save', finish, 'primary'); button(row, 'Discard', discard, 'danger');
      el.appendChild(card);
    }
    const list = $('#tripList'); list.innerHTML = '';
    if (!trips.length) list.innerHTML = '<p class="small muted">No saved trips yet. Record one, or import a GPX file.</p>';
    for (const t of trips) {
      const s = statsOf(t), d = document.createElement('div'); d.className = 'state';
      d.innerHTML = `<div class="nm">${esc(t.name)}<small>${fmtDist(s.dist)}${s.moving ? ' · ' + fmtTime(s.moving) : ''} · ${new Date(t.created).toLocaleDateString()}</small></div>`;
      button(d, shown.has(t.id) ? '◉' : '○', () => { if (shown.has(t.id)) { shown.delete(t.id); render(); requestRender(); } else { shown.add(t.id); render(); fit([t]); } }).title = 'Show on map';
      button(d, '⋯', () => tripMenu(t)).title = 'Trip options';
      list.appendChild(d);
    }
    $('#bGpxAll').style.display = trips.length > 1 ? '' : 'none';
    paint(); requestRender();
  }

  $('#fRec').onclick = () => { if (!rec) start(); openTab('trips'); };
  chip.onclick = () => openTab('trips');
  $('#bGpxIn').onclick = () => $('#fGpx').click();
  $('#fGpx').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); };
  $('#bGpxAll').onclick = () => exportGpx(trips, 'dirt-atlas-trips-' + new Date().toISOString().slice(0, 10));
  hooks.tab.push(t => { if (t === 'trips') render(); });
  hooks.units.push(render);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveActive(true);
    else if (rec && rec.state === 'rec') { holdScreen(true); tick(); }
  });
  window.addEventListener('pagehide', () => saveActive(true));

  dbReady.then(async () => {
    if (!db) return;
    const keys = await txp('trips', 'readonly', tx => tx.objectStore('trips').getAllKeys());
    const vals = await txp('trips', 'readonly', tx => tx.objectStore('trips').getAll());
    trips = vals.filter((v, i) => keys[i] !== 'active').sort((a, b) => b.created - a.created);
    rec = vals[keys.indexOf('active')] || null;
    if (rec) {
      pull();
      if (rec.state === 'rec' && native && Android.trackRunning()) { run(true); startGPS(); }
      else if (rec.state === 'rec') { rec.state = 'paused'; saveActive(true); toast('Trip recording was interrupted. Resume it in the Trips tab.', 5000); }
    }
    render();
  });
})();
