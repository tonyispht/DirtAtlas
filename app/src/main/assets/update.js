/* ---------------- APP UPDATES ---------------- */
/* Android: compares this install's build number with the latest GitHub release (tag build-N) and installs it.
   Web: the service worker already fetches new versions; this offers a reload once one is ready.
   Loaded after the main script in index.html, so it shares that script's globals. */
(function () {
  'use strict';
  const LATEST = 'https://api.github.com/repos/tonyispht/DirtAtlas/releases/latest';
  const native = !!(window.Android && Android.appBuild);
  const EVERY = 864e5; // automatic checks: once a day
  const info = $('#upInfo');
  let busyChecking = false, downloading = false;

  /* don't interrupt a ride or cover another popup */
  const goodTime = () => !nav.on && $('#modalBg').style.display !== 'flex' && !(window.Android && Android.trackRunning && Android.trackRunning())
    && !($('#dash') && $('#dash').style.display === 'flex');

  async function checkNative(manual) {
    const r = await fetch(LATEST, {cache: 'no-store', headers: {Accept: 'application/vnd.github+json'}});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rel = await r.json(), m = /^build-(\d+)$/.exec(rel.tag_name || '');
    if (!m || !(rel.assets || []).some(a => a.name === 'DirtAtlas.apk')) throw new Error('No app download in the latest release');
    const build = +m[1], mine = Android.appBuild();
    if (build <= mine) { localStorage.setItem('da_upchecked', Date.now()); info.textContent = `Build ${mine} · up to date`; if (manual) toast('You have the latest version'); return; }
    info.textContent = `Build ${mine} · build ${build} is available`;
    if (!manual && !goodTime()) return; // try again next time the app is opened
    localStorage.setItem('da_upchecked', Date.now());
    const rec = Android.trackRunning && Android.trackRunning();
    const v = await modal(`<h2>Update available</h2><p>Dirt Atlas build ${build} is out. You have build ${mine}.</p><p class="small muted">Your maps, trips and settings are kept. Android will ask you to confirm the install.</p>${rec ? '<p class="small warn">A trip is recording. Save it before updating, or recording will stop.</p>' : ''}`,
      [['Update now', true, 'primary'], ['Not now', false]]);
    if (v) { downloading = true; busy(`Downloading build ${build}…`); Android.installUpdate(build); }
  }
  async function checkWeb(manual) {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (!reg) { if (manual) toast('Reload the page to get the latest version'); return; }
    await reg.update();
    localStorage.setItem('da_upchecked', Date.now());
    if (manual && !reg.installing && !reg.waiting) toast('You have the latest version');
  }
  async function check(manual) {
    if (busyChecking || downloading) return;
    if (!navigator.onLine) { if (manual) toast('You are offline'); return; }
    busyChecking = true;
    try { await (native ? checkNative(manual) : checkWeb(manual)); }
    catch (e) { logErr('Update check: ' + e.message); if (manual) toast('Could not check for updates: ' + e.message, 5000); }
    finally { busyChecking = false; }
  }

  /* called by MainActivity while the new APK downloads */
  window.onUpdate = (state, detail) => {
    if (state === 'progress') { if (downloading) $('#busyTxt').textContent = `Downloading update… ${detail}%`; return; }
    downloading = false; unbusy();
    if (state === 'error') modal(`<h2>Update failed</h2><p class="small">${esc(detail)}</p>`);
    else if (state === 'allow') toast('Allow installs from Dirt Atlas, then go back. The install will continue.', 6000);
  };

  /* web: a new service worker has taken over, so this page is now out of date */
  if (!native && navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (!goodTime()) { toast('A new version is ready. Reload when you are done.', 5000); return; }
      if (await modal('<h2>New version ready</h2><p class="small">Reload to use it.</p>', [['Reload', true, 'primary'], ['Later', false]])) location.reload();
    });
  }

  const auto = () => { if (S.autoUpdate && Date.now() - (+localStorage.getItem('da_upchecked') || 0) > EVERY) check(false); };
  $('#sAutoUp').checked = S.autoUpdate;
  $('#sAutoUp').onchange = e => { S.autoUpdate = e.target.checked; saveS(); auto(); };
  $('#bUpCheck').onclick = () => check(true);
  info.textContent = native ? `Build ${Android.appBuild()}` : 'Web version';
  window.addEventListener('online', auto);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') auto(); });
  dbReady.then(() => setTimeout(auto, 3000));
})();
