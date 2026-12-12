package com.tonyispht.dirtatlas
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/* Downloads a release APK from this app's GitHub releases and hands it to the Android installer.
   Android itself refuses an update that isn't signed with the same key, and always asks the user. */
class Updater(private val activity: Activity, private val report: (state: String, detail: String) -> Unit) {
  private var waiting: File? = null  // downloaded, waiting for "install unknown apps" to be allowed
  @Volatile private var busy = false

  @Suppress("DEPRECATION")
  fun appBuild(): Int = activity.packageManager.getPackageInfo(activity.packageName, 0).versionCode

  fun download(build: Int) {
    if (busy) return
    busy = true
    Thread {
      try {
        val dir = File(activity.cacheDir, "update").apply { deleteRecursively(); mkdirs() }
        val apk = File(dir, "DirtAtlas.apk")
        // only the build number comes from the page, so nothing but our own releases can be fetched
        val c = URL("https://github.com/tonyispht/DirtAtlas/releases/download/build-$build/DirtAtlas.apk").openConnection() as HttpURLConnection
        c.connectTimeout = 20000; c.readTimeout = 60000
        if (c.responseCode != 200) throw Exception("Download failed (HTTP ${c.responseCode})")
        val total = c.contentLengthLong; var read = 0L; var shown = -1
        c.inputStream.use { input -> apk.outputStream().use { out ->
          val buf = ByteArray(65536)
          while (true) {
            val n = input.read(buf); if (n < 0) break
            out.write(buf, 0, n); read += n
            val pct = if (total > 0) (read * 100 / total).toInt() else 0
            if (pct != shown) { shown = pct; report("progress", pct.toString()) }
          }
        } }
        if (total > 0 && read != total) throw Exception("Download was cut off. Try again.")
        val info = activity.packageManager.getPackageArchiveInfo(apk.path, 0)
        if (info == null || info.packageName != activity.packageName) throw Exception("The download is not a Dirt Atlas app file")
        activity.runOnUiThread { install(apk) }
      } catch (e: Exception) { report("error", e.message ?: e.toString()) }
      finally { busy = false }
    }.start()
  }

  private fun install(apk: File) {
    try {
      if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
        waiting = apk
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
        report("allow", "")
        return
      }
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.update", apk)
      activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      report("done", "")
    } catch (e: Exception) { report("error", e.message ?: e.toString()) }
  }

  /* back from the settings screen: continue if installs are now allowed, otherwise drop it */
  fun resume() {
    val apk = waiting ?: return
    waiting = null
    if (Build.VERSION.SDK_INT >= 26 && activity.packageManager.canRequestPackageInstalls()) install(apk)
  }
}
