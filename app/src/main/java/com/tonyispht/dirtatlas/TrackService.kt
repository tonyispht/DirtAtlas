package com.tonyispht.dirtatlas
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.io.File

/* Keeps recording a trip while the screen is off or the app is in the background.
   Each GPS fix is appended to a log file: time,lat,lon,accuracy,altitude */
class TrackService : Service(), LocationListener {
  companion object {
    @Volatile var running = false
    fun log(c: Context) = File(c.filesDir, "track.log")
  }

  override fun onBind(i: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
      ServiceCompat.startForeground(this, 1, notification(), type)
      if (!running) {
        getSystemService(LocationManager::class.java).requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 3f, this, mainLooper)
        running = true
      }
    } catch (e: Exception) { stopSelf(); return START_NOT_STICKY } // location permission revoked, or no GPS
    return START_STICKY
  }

  private fun notification(): Notification {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel("track", "Trip recording", NotificationManager.IMPORTANCE_LOW))
    val open = PendingIntent.getActivity(this, 0, packageManager.getLaunchIntentForPackage(packageName)!!, PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Builder(this, "track").setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle("Recording trip").setContentText("Tap to open Dirt Atlas").setContentIntent(open).setOngoing(true).build()
  }

  override fun onLocationChanged(l: Location) {
    val alt = if (l.hasAltitude()) l.altitude.toString() else ""
    try { log(this).appendText("${l.time},${l.latitude},${l.longitude},${l.accuracy},$alt\n") } catch (e: Exception) {}
  }
  // Android 10 and older call these; without them the service would crash there
  @Deprecated("Deprecated in Java") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
  override fun onProviderEnabled(provider: String) {}
  override fun onProviderDisabled(provider: String) {}

  override fun onDestroy() {
    getSystemService(LocationManager::class.java).removeUpdates(this)
    running = false
    super.onDestroy()
  }
}
