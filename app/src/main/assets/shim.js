/* Dirt Atlas web shim: only loaded by the GitHub Pages build (never in the Android APK).
   Registers the offline service worker, loads Dash mode (the APK does this from MainActivity),
   and shows a one-time "Add to Home Screen" hint on iPhone/iPad. */
(function () {
  'use strict';
  if (window.Android) return; // inside the APK: nothing to do

  // Offline support
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  // Dash mode (fullscreen speedometer) needs the page's globals, so load it after the page is ready
  function loadDash() {
    if (window.__dashLoaded || window.__dashLoading) return;
    window.__dashLoading = 1;
    var s = document.createElement('script'); s.src = 'dash.js';
    s.onerror = function () { window.__dashLoading = 0; };
    document.body.appendChild(s);
  }
  if (document.readyState === 'complete') loadDash(); else addEventListener('load', loadDash);

  // Browser back button closes Dash mode instead of leaving the page
  addEventListener('load', function () {
    try { history.pushState({da: 1}, ''); } catch (e) {}
    addEventListener('popstate', function () {
      if (window.dashBack && window.dashBack()) { try { history.pushState({da: 1}, ''); } catch (e) {} }
    });
  });

  // iOS: Safari has no install prompt, so explain Add to Home Screen once
  var ua = navigator.userAgent;
  var iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  var seen = false; try { seen = localStorage.getItem('da_ios_hint') === '1'; } catch (e) {}
  if (!iOS || standalone || seen) return;
  addEventListener('load', function () {
    setTimeout(function () {
      var b = document.createElement('div');
      b.setAttribute('role', 'dialog');
      b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:99999;background:#221d17;color:#f0e7d8;border:1px solid #3d3329;border-radius:14px;padding:14px 44px 14px 14px;font:14px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)';
      var inApp = !/Safari/.test(ua) || /CriOS|FxiOS|EdgiOS/.test(ua);
      b.innerHTML = '<b style="color:#e0a03a">Install Dirt Atlas</b><br>' + (inApp
        ? 'Open this page in <b>Safari</b>, then tap <b>Share</b> \u2192 <b>Add to Home Screen</b> for full-screen, offline use.'
        : 'Tap <b>Share</b> <span style="font-size:16px">\u2B06\uFE0E</span> below, then <b>Add to Home Screen</b> for full-screen, offline use.');
      var x = document.createElement('button');
      x.textContent = '\u2715'; x.setAttribute('aria-label', 'Close');
      x.style.cssText = 'position:absolute;top:8px;right:8px;background:none;border:0;color:#a99b86;font-size:18px;padding:6px 10px';
      x.onclick = function () { b.remove(); try { localStorage.setItem('da_ios_hint', '1'); } catch (e) {} };
      b.appendChild(x); document.body.appendChild(b);
    }, 2500);
  });
})();
