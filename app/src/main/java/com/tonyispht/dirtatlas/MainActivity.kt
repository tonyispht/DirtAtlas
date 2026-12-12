package com.tonyispht.dirtatlas
import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.*
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.*
import android.widget.Toast
import android.app.AlertDialog
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream
import java.io.FilterInputStream
import java.io.InputStream
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile

class MainActivity : Activity() {
  private lateinit var web: WebView
  private var tts: TextToSpeech? = null
  private var fileCb: ValueCallback<Array<Uri>>? = null
  private var geoCb: GeolocationPermissions.Callback? = null
  private var geoOrigin: String? = null
  private val outs = HashMap<Int, Pair<OutputStream, String>>()
  private var nextId = 1
  private val updater by lazy { Updater(this) { state, detail -> js("window.onUpdate&&onUpdate(${q(state)},${q(detail)})") } }

  override fun onCreate(b: Bundle?) {
    super.onCreate(b)
    tts = TextToSpeech(this) {}
    val dlDir = File(filesDir, "dl").apply { mkdirs() }
    val loader = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).addPathHandler("/dl/", WebViewAssetLoader.InternalStoragePathHandler(this, dlDir)).build()
    web = WebView(this)
    setContentView(web)
    web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; databaseEnabled = true; setGeolocationEnabled(true); mediaPlaybackRequiresUserGesture = false }
    web.webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = loader.shouldInterceptRequest(r.url)
      override fun onPageFinished(v: WebView, url: String?) {
        // Dash mode (fullscreen speedometer) lives in assets/dash.js; load it once the page and its globals exist
        v.evaluateJavascript("(function(){if(window.__dashLoaded||window.__dashLoading)return;window.__dashLoading=1;var s=document.createElement('script');s.src='/assets/dash.js';s.onerror=function(){window.__dashLoading=0};document.body.appendChild(s)})()", null)
      }
      override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
        if (r.url.host == "appassets.androidplatform.net") return false
        try { startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (e: Exception) {}
        return true
      }
    }
    web.webChromeClient = object : WebChromeClient() {
      override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) cb.invoke(origin, true, true)
        else { geoCb = cb; geoOrigin = origin; requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 1) }
      }
      override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
        fileCb?.onReceiveValue(null); fileCb = cb
        startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE), 2); return true
      }
    }
    web.addJavascriptInterface(Bridge(), "Android")
    web.loadUrl("https://appassets.androidplatform.net/assets/index.html")
    checkInternet()
  }
  private fun checkInternet() {
    val cm = getSystemService(ConnectivityManager::class.java)
    val caps = cm.getNetworkCapabilities(cm.activeNetwork)
    if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return // truly offline: fine, app works offline
    Thread {
      val ok = try { val c = URL("https://overpass-api.de/api/status").openConnection() as HttpURLConnection; c.connectTimeout = 8000; c.readTimeout = 8000; c.responseCode; c.disconnect(); true } catch (e: Exception) { false }
      if (!ok) runOnUiThread { askInternet() }
    }.start()
  }
  private fun askInternet() {
    AlertDialog.Builder(this).setTitle("Allow internet access?")
      .setMessage("Dirt Atlas needs internet only to download map data. Your phone seems to be blocking it for this app.\n\nIn App info, open Mobile data / Wi-Fi (or Network permissions) and allow both Wi-Fi and mobile data, and turn off data saver restrictions for Dirt Atlas.")
      .setPositiveButton("Open settings") { _, _ -> startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) }
      .setNegativeButton("Not now", null).show()
  }
  override fun onResume() { super.onResume(); updater.resume(); if (::web.isInitialized) web.evaluateJavascript("window.updateNet&&updateNet()", null) }
  override fun onRequestPermissionsResult(c: Int, p: Array<String>, r: IntArray) {
    if (c == 1) { geoCb?.invoke(geoOrigin, r.isNotEmpty() && r[0] == PackageManager.PERMISSION_GRANTED, true); geoCb = null }
  }
  override fun onActivityResult(c: Int, res: Int, data: Intent?) {
    if (c == 2) { fileCb?.onReceiveValue(if (res == RESULT_OK && data?.data != null) arrayOf(data.data!!) else null); fileCb = null }
  }
  override fun onBackPressed() {
    // Dash mode gets the back press first (closes the overlay instead of leaving the page/app)
    web.evaluateJavascript("(window.dashBack&&window.dashBack())?1:0") { r -> if (r != "1") backOrExit() }
  }
  private fun backOrExit() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }
  // Named applyImmersive (not setImmersive): android.app.Activity already has a public setImmersive(boolean)
  private fun applyImmersive(on: Boolean) {
    if (Build.VERSION.SDK_INT >= 30) {
      val c = window.insetsController ?: return
      if (on) { c.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; c.hide(WindowInsets.Type.systemBars()) }
      else c.show(WindowInsets.Type.systemBars())
    } else {
      val f = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
      window.decorView.systemUiVisibility = if (on) f else View.SYSTEM_UI_FLAG_VISIBLE
    }
  }
  private fun setOrient(mode: String) {
    requestedOrientation = when (mode) { "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT; "landscape" -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE; else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
  }
  override fun onDestroy() { tts?.shutdown(); super.onDestroy() }

  private fun js(code: String) = runOnUiThread { web.evaluateJavascript(code, null) }
  private fun q(x: String) = "'" + x.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ") + "'"
  inner class Bridge {
    @JavascriptInterface fun dlStart(url: String, name: String) {
      Thread {
        try {
          val out = File(File(filesDir, "dl").apply { mkdirs() }, name)
          val c = URL(url).openConnection() as HttpURLConnection
          c.instanceFollowRedirects = true; c.connectTimeout = 20000; c.readTimeout = 90000
          if (c.responseCode != 200) throw Exception(if (c.responseCode == 404) "This state's data package isn't built yet" else "HTTP ${c.responseCode}")
          val total = c.contentLengthLong; var read = 0L; var last = 0L
          val counting = object : FilterInputStream(c.inputStream) {
            override fun read(b: ByteArray, off: Int, len: Int): Int { val n = super.read(b, off, len); if (n > 0) read += n; return n }
          }
          GZIPInputStream(counting, 65536).use { gz -> out.outputStream().use { os ->
            val buf = ByteArray(65536)
            while (true) { val n = gz.read(buf); if (n < 0) break; os.write(buf, 0, n)
              val now = System.currentTimeMillis(); if (now - last > 400) { last = now; js("onNativeDl(${q(name)},'progress',$read,$total)") } }
          } }
          js("onNativeDl(${q(name)},'done',$read,$total)")
        } catch (e: Exception) { js("onNativeDl(${q(name)},'error',${q(e.message ?: e.toString())},0)") }
      }.start()
    }
    /* trip recording: TrackService logs fixes to a file that trips.js reads */
    @JavascriptInterface fun trackStart(reset: Boolean): String {
      if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
        runOnUiThread { requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 3) }
        return "permission"
      }
      // only affects whether the "recording" notification is visible; recording works either way
      if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
        runOnUiThread { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4) }
      if (reset) TrackService.log(this@MainActivity).delete()
      return try { ContextCompat.startForegroundService(this@MainActivity, Intent(this@MainActivity, TrackService::class.java)); "ok" } catch (e: Exception) { "error" }
    }
    @JavascriptInterface fun trackStop() { stopService(Intent(this@MainActivity, TrackService::class.java)) }
    @JavascriptInterface fun trackRunning(): Boolean = TrackService.running
    @JavascriptInterface fun trackRead(offset: Int): String {
      val f = TrackService.log(this@MainActivity)
      if (offset < 0 || f.length() <= offset) return ""
      return RandomAccessFile(f, "r").use { r ->
        val buf = ByteArray(minOf(f.length() - offset, 262144L).toInt())
        r.seek(offset.toLong()); r.readFully(buf)
        String(buf, 0, buf.lastIndexOf('\n'.code.toByte()) + 1, Charsets.US_ASCII)
      }
    }
    @JavascriptInterface fun appBuild(): Int = updater.appBuild()
    @JavascriptInterface fun installUpdate(build: Int) { updater.download(build) }
    @JavascriptInterface fun dlDelete(name: String) { File(File(filesDir, "dl"), name).delete() }
    @JavascriptInterface fun speak(t: String) { tts?.speak(t, TextToSpeech.QUEUE_FLUSH, null, "da") }
    @JavascriptInterface fun keepScreenOn(on: Boolean) = runOnUiThread {
      if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    @JavascriptInterface fun immersive(on: Boolean) { runOnUiThread { applyImmersive(on) } }
    @JavascriptInterface fun orientation(mode: String) { runOnUiThread { setOrient(mode) } }
    @JavascriptInterface fun fileBegin(name: String, mime: String): Int {
      val os: OutputStream = if (Build.VERSION.SDK_INT >= 29) {
        val cv = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, mime) }
        contentResolver.openOutputStream(contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv)!!)!!
      } else File(getExternalFilesDir(null), name).outputStream()
      val id = nextId++; outs[id] = Pair(os, name); return id
    }
    @JavascriptInterface fun fileChunk(id: Int, b64: String) { outs[id]?.first?.write(Base64.decode(b64, Base64.DEFAULT)) }
    @JavascriptInterface fun fileEnd(id: Int) { outs.remove(id)?.let { it.first.close(); runOnUiThread { Toast.makeText(this@MainActivity, "Saved to Downloads: ${it.second}", Toast.LENGTH_LONG).show() } } }
  }
}
