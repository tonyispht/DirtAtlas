package com.tonyispht.dirtatlas
import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.*
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.WindowManager
import android.webkit.*
import android.widget.Toast
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.OutputStream

class MainActivity : Activity() {
  private lateinit var web: WebView
  private var tts: TextToSpeech? = null
  private var fileCb: ValueCallback<Array<Uri>>? = null
  private var geoCb: GeolocationPermissions.Callback? = null
  private var geoOrigin: String? = null
  private val outs = HashMap<Int, Pair<OutputStream, String>>()
  private var nextId = 1

  override fun onCreate(b: Bundle?) {
    super.onCreate(b)
    tts = TextToSpeech(this) {}
    val loader = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
    web = WebView(this)
    setContentView(web)
    web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; databaseEnabled = true; setGeolocationEnabled(true); mediaPlaybackRequiresUserGesture = false }
    web.webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = loader.shouldInterceptRequest(r.url)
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
  }
  override fun onRequestPermissionsResult(c: Int, p: Array<String>, r: IntArray) {
    if (c == 1) { geoCb?.invoke(geoOrigin, r.isNotEmpty() && r[0] == PackageManager.PERMISSION_GRANTED, true); geoCb = null }
  }
  override fun onActivityResult(c: Int, res: Int, data: Intent?) {
    if (c == 2) { fileCb?.onReceiveValue(if (res == RESULT_OK && data?.data != null) arrayOf(data.data!!) else null); fileCb = null }
  }
  override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }
  override fun onDestroy() { tts?.shutdown(); super.onDestroy() }

  inner class Bridge {
    @JavascriptInterface fun speak(t: String) { tts?.speak(t, TextToSpeech.QUEUE_FLUSH, null, "da") }
    @JavascriptInterface fun keepScreenOn(on: Boolean) = runOnUiThread {
      if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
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
