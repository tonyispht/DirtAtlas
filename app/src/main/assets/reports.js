/* ---------------- ROAD REPORTS ---------------- */
/* "This road is gated / not public / washed out". Reports are shared through OpenStreetMap Notes
   (public, no account or server needed): other riders download them, and OSM mappers can fix the map itself.
   Loaded after the main script in index.html, so it shares that script's globals. */
(function () {
  'use strict';
  const API = 'https://api.openstreetmap.org/api/0.6/notes';
  const MOTOR = ['moto', 'atv', '4x4'];
  const TYPES = {
    gated: {ico: '🚧', label: 'Locked gate', blocks: MOTOR},
    private: {ico: '⛔', label: 'Private / not public', blocks: null},  // null = every profile
    closed: {ico: '🚫', label: 'Closed (agency or seasonal)', blocks: null},
    washed: {ico: '🌊', label: 'Impassable / washed out', blocks: [...MOTOR, 'bike']},
    gone: {ico: '❓', label: 'Road does not exist', blocks: null}
  };
  const DAY = 864e5, PER_DAY = 5, REFRESH_MS = 6 * 36e5;
  let st = {mine: [], community: [], ignored: [], fetched: 0, sentAt: []};
  let sending = false, fetching = null, ready = false;

  const save = () => db ? txp('extra', 'readwrite', tx => tx.objectStore('extra').put(st, 'reports')) : Promise.resolve();
  function all() {
    const mine = new Set(st.mine.map(r => r.rid)), ign = new Set(st.ignored);
    return st.mine.concat(st.community.filter(r => !mine.has(r.rid) && !ign.has(r.rid)));
  }
  const blocksProfile = r => !TYPES[r.type].blocks || TYPES[r.type].blocks.includes(S.profile);
  function changed() { lastGraph && (lastGraph.blocks = null); summary(); requestRender(); }

  /* ---------- sharing ---------- */
  function noteText(r) {
    return `#DirtAtlas road report: ${TYPES[r.type].label}\n${r.text}\n${r.road ? 'Road: ' + r.road + '\n' : ''}${r.way ? 'https://www.openstreetmap.org/way/' + r.way + '\n' : ''}[DirtAtlas type=${r.type}${r.way ? ' way=' + r.way : ''} id=${r.rid}]`;
  }
  function parseNote(f) {
    const p = f.properties, c = p.comments && p.comments[0]; if (!c || p.status !== 'open') return null;
    const m = /\[DirtAtlas type=(\w+)(?: way=(\d+))? id=([a-z0-9]+)\]/.exec(c.text || ''); if (!m || !Object.hasOwn(TYPES, m[1])) return null;
    const [lon, lat] = f.geometry.coordinates;
    const text = c.text.split('\n').slice(1).filter(l => !/^(Road: |https:\/\/www\.openstreetmap\.org\/way\/|\[DirtAtlas )/.test(l)).join(' ').slice(0, 400);
    return {rid: m[3], type: m[1], way: m[2] ? +m[2] : 0, lat, lon, text, noteId: +p.id, created: Date.parse(String(p.date_created).replace(' UTC', 'Z').replace(' ', 'T')) || 0};
  }
  /* Download everyone's open reports. Resolves true on success. */
  function refresh() {
    if (fetching) return fetching;
    return fetching = (async () => {
      try {
        const r = await fetch(API + '/search.json?q=DirtAtlas&closed=0&limit=10000');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        st.community = (await r.json()).features.map(parseNote).filter(Boolean); st.fetched = Date.now();
        for (const m of st.mine) { const c = st.community.find(x => x.rid === m.rid); if (c) { m.status = 'sent'; m.noteId = c.noteId; } }
        await save(); changed(); return true;
      } catch (e) { logErr('Road reports: ' + e.message); return false; }
      finally { fetching = null; }
    })();
  }
  /* Send reports made offline or that failed earlier. The user already confirmed each one. */
  async function flush() {
    if (!ready || sending || !navigator.onLine) return;
    sending = true;
    try {
      // a request that got no answer may still have arrived, so check before sending it again
      if (st.mine.some(r => r.status === 'pending' && r.tried) && !(await refresh())) return;
      for (const r of st.mine.filter(x => x.status === 'pending')) {
        st.sentAt = st.sentAt.filter(t => Date.now() - t < DAY);
        if (st.sentAt.length >= PER_DAY) break;
        r.tried = true; await save();
        let resp;
        try { resp = await fetch(API + '.json', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({lat: r.lat.toFixed(7), lon: r.lon.toFixed(7), text: noteText(r)}).toString()}); }
        catch (e) { break; }
        if (resp.ok) {
          r.status = 'sent'; st.sentAt.push(Date.now());
          try { r.noteId = +(await resp.json()).properties.id; } catch (e) {}
          toast('Report shared. Thanks for helping other riders.');
        } else if (resp.status === 429 || resp.status >= 500) { r.tried = false; break; }
        else { r.status = 'refused'; toast(`OpenStreetMap refused the report (HTTP ${resp.status}). It is saved on this device only.`, 6000); }
        await save();
      }
    } finally { sending = false; await save(); summary(); }
  }

  /* ---------- making a report ---------- */
  async function nearestRoad(lat, lon, maxM) {
    const T = await getTile(tileKey(lat, lon)); if (!T) return null;
    const kx = 111320 * Math.cos(lat * D2R), ky = 110540; let best = null, bd = maxM * maxM;
    for (let w = 0; w < T.wIds.length; w++) for (let q = T.wStart[w] + 1; q < T.wStart[w + 1]; q++) {
      const a = T.wNodes[q - 1], b = T.wNodes[q];
      const ax = (T.lon[a] - lon) * kx, ay = (T.lat[a] - lat) * ky, dx = (T.lon[b] - lon) * kx - ax, dy = (T.lat[b] - lat) * ky - ay, L2 = dx * dx + dy * dy;
      const u = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0, ex = ax + u * dx, ey = ay + u * dy, d = ex * ex + ey * ey;
      if (d < bd) { bd = d; best = {way: T.wIds[w], road: T.wName[w] >= 0 ? T.names[T.wName[w]] : '', lat: lat + ey / ky, lon: lon + ex / kx}; }
    }
    return best;
  }
  async function reportAt(lat, lon, maxM = 50) {
    const hit = await nearestRoad(lat, lon, Math.max(30, maxM));
    const at = hit || {way: 0, road: '', lat, lon};
    const where = hit ? (hit.road || 'Unnamed road') : 'No downloaded road here. The report will mark this spot.';
    let type = 'gated', text = '', share = true, err = '';
    for (;;) {
      const v = await modal(`<h2>Report a road</h2><p class="small muted">${esc(where)}<br>${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}</p>
        <div class="set"><select id="rpType">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${t.ico} ${t.label}</option>`).join('')}</select></div>
        <div class="set"><label>What did you see?</label><textarea id="rpText" rows="3" maxlength="300" placeholder="e.g. Locked steel gate with a No Trespassing sign">${esc(text)}</textarea></div>
        <label class="tog"><span>Share with other riders</span><input type="checkbox" id="rpShare" ${share ? 'checked' : ''}></label>
        <p class="small muted">Shared reports are posted publicly and permanently as an OpenStreetMap note at this location. Only report what you saw yourself, and leave out names and personal details.</p>
        ${err ? `<p class="small warn">${err}</p>` : ''}`, [['Save report', 'ok', 'primary'], ['Cancel', null]]);
      if (v !== 'ok') return;
      type = $('#rpType').value; text = $('#rpText').value.trim(); share = $('#rpShare').checked;
      if (share && text.length < 10) { err = 'Add a short description (10 characters or more) so others can trust the report.'; continue; }
      break;
    }
    const r = {rid: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), type, way: at.way, road: at.road, lat: +at.lat.toFixed(7), lon: +at.lon.toFixed(7), text, created: Date.now(), status: share ? 'pending' : 'local'};
    st.mine.push(r); await save(); changed();
    const capped = st.sentAt.filter(t => Date.now() - t < DAY).length >= PER_DAY;
    toast(!share ? 'Saved on this device' : capped ? `Saved. Limit of ${PER_DAY} shared reports a day reached; this one sends later.` : navigator.onLine ? 'Saved. Sharing…' : 'Saved. It will be shared when you are back online.', 4000);
    flush();
    if (nav.on && route && !route.track && blocksProfile(r) && S.avoidReports && near(route.geom).includes(r)) reroute(true);
  }
  function pickOnMap() {
    startPick('cb', null, 'Tap the road to report', p => reportAt(p.lat, p.lon, 30 * 40075016.7 * Math.cos(p.lat * D2R) / scale()));
  }
  async function reportMenu() {
    if (!db) { toast('Storage is unavailable'); return; }
    const fresh = gps && Date.now() - gps.t < 15000;
    if (!fresh) { startGPS(); pickOnMap(); return; }
    const v = await modal('<h2>Report a road</h2><p class="small muted">Gated, private, closed or washed out?</p>', [['📍 Where I am', 'here', 'primary'], ['👆 Pick on map', 'pick'], ['Cancel', null]]);
    if (v === 'here') reportAt(gps.lat, gps.lon, Math.min(60, Math.max(30, gps.acc)));
    else if (v === 'pick') pickOnMap();
  }

  /* ---------- viewing ---------- */
  async function details(r) {
    const mine = st.mine.includes(r), t = TYPES[r.type];
    const status = !mine ? 'From another rider · not verified' : {local: 'Only on this device', pending: 'Waiting to be shared', sent: 'Shared', refused: 'Only on this device (sharing was refused)'}[r.status];
    const btns = [];
    if (r.noteId) btns.push(['Open note', 'osm']);
    btns.push(mine ? ['Remove here', 'del', 'danger'] : ['Ignore this report', 'ign', 'danger'], ['Close', null]);
    const v = await modal(`<h2>${t.ico} ${t.label}</h2><p>${esc(r.text || '')}</p><p class="small muted">${esc(r.road || '')}${r.road ? '<br>' : ''}${r.created ? new Date(r.created).toLocaleDateString() + ' · ' : ''}${status}</p>${mine && r.status === 'sent' ? '<p class="small muted">Removing it here does not delete the public note. Comment on the note if it is no longer true.</p>' : ''}`, btns);
    if (v === 'osm') window.open('https://www.openstreetmap.org/note/' + r.noteId, '_blank');
    else if (v === 'del') { st.mine = st.mine.filter(x => x !== r); if (r.noteId) st.ignored.push(r.rid); await save(); changed(); }
    else if (v === 'ign') { st.ignored.push(r.rid); await save(); changed(); }
  }
  hooks.drawOver.push(() => {
    if (view.z < 9) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const r of all()) {
      const [x, y] = toScr(lon2x(r.lon), lat2y(r.lat)); if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      ctx.fillStyle = '#2a1512'; ctx.strokeStyle = '#ff6a55'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill(); ctx.stroke();
      ctx.font = '12px system-ui'; ctx.fillStyle = '#fff'; ctx.fillText(TYPES[r.type].ico, x, y + 1);
    }
  });
  hooks.tap.push((sx, sy) => {
    if (view.z < 9) return false;
    let best = null, bd = 20;
    for (const r of all()) { const [x, y] = toScr(lon2x(r.lon), lat2y(r.lat)); const d = Math.hypot(x - sx, y - sy); if (d < bd) { bd = d; best = r; } }
    if (best) details(best);
    return !!best;
  });
  hooks.ctx.push((add, p) => add('🚧 Report gated / not public', () => reportAt(p.lat, p.lon, 30 * 40075016.7 * Math.cos(p.lat * D2R) / scale())));

  /* ---------- routing ---------- */
  /* Map of graph way -> positions (segment index + fraction) that the router must not cross */
  function routeBlocks(G) {
    if (!S.avoidReports) return null;
    const out = new Map();
    for (const r of all()) {
      if (!blocksProfile(r)) continue;
      let gw = r.way ? G.wayId.get(r.way) : undefined, pos = null;
      if (gw !== undefined) {
        const T = G.wTile[gw], l = G.wLocal[gw], s0 = T.wStart[l], kx = 111320 * Math.cos(r.lat * D2R), ky = 110540; let bd = 100 * 100;
        for (let q = s0 + 1; q < T.wStart[l + 1]; q++) {
          const a = T.wNodes[q - 1], b = T.wNodes[q];
          const ax = (T.lon[a] - r.lon) * kx, ay = (T.lat[a] - r.lat) * ky, dx = (T.lon[b] - r.lon) * kx - ax, dy = (T.lat[b] - r.lat) * ky - ay, L2 = dx * dx + dy * dy;
          const u = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0, d = (ax + u * dx) ** 2 + (ay + u * dy) ** 2;
          if (d < bd) { bd = d; pos = q - 1 - s0 + u; }
        }
      }
      if (pos == null) { const sn = snap(G, r.lat, r.lon, null, 25); if (!sn) continue; gw = sn.gw; pos = sn.p + sn.t; } // way was re-split in newer map data
      if (!out.has(gw)) out.set(gw, []);
      out.get(gw).push(pos);
    }
    return out.size ? out : null;
  }
  /* reports within 30 m of a route or track line */
  function near(geom) {
    let s = 90, n = -90, w = 180, e = -180;
    for (const [la, lo] of geom) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
    return all().filter(r => {
      if (!blocksProfile(r) || r.lat < s - 0.001 || r.lat > n + 0.001 || r.lon < w - 0.001 || r.lon > e + 0.001) return false;
      const kx = 111320 * Math.cos(r.lat * D2R), ky = 110540;
      for (let i = 1; i < geom.length; i++) {
        const ax = (geom[i-1][1] - r.lon) * kx, ay = (geom[i-1][0] - r.lat) * ky, dx = (geom[i][1] - r.lon) * kx - ax, dy = (geom[i][0] - r.lat) * ky - ay, L2 = dx * dx + dy * dy;
        const u = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        if ((ax + u * dx) ** 2 + (ay + u * dy) ** 2 < 900) return true;
      }
      return false;
    });
  }
  function routeWarning(el, r) {
    const hits = near(r.geom); if (!hits.length) return;
    const d = document.createElement('div'); d.className = 'warn'; d.textContent = `⚠ ${hits.length} road report${hits.length > 1 ? 's' : ''} along this ${r.track ? 'track' : 'route'}:`;
    for (const h of hits.slice(0, 5)) { const b = document.createElement('button'); b.textContent = `${TYPES[h.type].ico} ${TYPES[h.type].label}`; b.style.margin = '4px 4px 0 0'; b.onclick = () => { setFollow(false); setView(h.lat, h.lon, Math.max(view.z, 14)); collapseSheet(); details(h); }; d.appendChild(b); }
    el.appendChild(d);
  }

  /* ---------- settings ---------- */
  function summary() {
    const el = $('#rpInfo'); if (!el) return;
    const waiting = st.mine.filter(r => r.status === 'pending').length;
    el.textContent = `${st.community.length} shared report${st.community.length === 1 ? '' : 's'} from riders · ${st.mine.length} of yours${waiting ? ` (${waiting} waiting to send)` : ''} · ${st.fetched ? 'updated ' + new Date(st.fetched).toLocaleString() : 'not downloaded yet'}`;
  }
  $('#bRpRefresh').onclick = async () => { if (!navigator.onLine) { toast('You are offline'); return; } toast('Updating road reports…'); const ok = await refresh(); toast(ok ? 'Road reports updated' : 'Could not reach OpenStreetMap'); flush(); };
  $('#bRpUnignore').onclick = async () => { st.ignored = []; await save(); changed(); toast('Ignored reports are showing again'); };
  $('#fReport').onclick = reportMenu;
  $('#navReport').onclick = reportMenu;

  const update = async () => { if (navigator.onLine && Date.now() - st.fetched > REFRESH_MS) await refresh(); flush(); };
  window.addEventListener('online', update);
  document.addEventListener('visibilitychange', () => { if (ready && document.visibilityState === 'visible') update(); });

  window.reports = {blocks: routeBlocks, warn: routeWarning, any: () => all().some(blocksProfile)};
  dbReady.then(async () => {
    if (!db) return;
    st = Object.assign(st, (await txp('extra', 'readonly', tx => tx.objectStore('extra').get('reports'))) || {});
    ready = true; changed(); update();
  });
})();
