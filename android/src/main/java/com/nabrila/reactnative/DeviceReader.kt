package com.nabrila.reactnative

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.util.Locale

/** "Android 14 (API 34)": what the manifest and the viewer show for the OS. */
internal fun osVersionOf(release: String?, sdk: Int): String =
  "Android ${release.orEmpty().ifEmpty { "?" }} (API $sdk)"

/** The phone as the manifest describes it. */
internal class DeviceSnapshot(
  val osVersion: String,
  val logicalWidth: Double,
  val logicalHeight: Double,
  val pixelRatio: Double,
  val textScaleFactor: Double,
  val locale: String,
)

/** What the manifest says about the host app; empty strings when unknown. */
internal class AppSnapshot(val appName: String, val appVersion: String, val buildNumber: String)

internal object DeviceReader {
  fun app(context: Context): AppSnapshot {
    val name = try {
      context.applicationInfo.loadLabel(context.packageManager).toString()
    } catch (_: Throwable) {
      ""
    }
    val info = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION") context.packageManager.getPackageInfo(context.packageName, 0)
      }
    } catch (_: Throwable) {
      null
    }
    val build = when {
      info == null -> ""
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.P -> info.longVersionCode.toString()
      else -> @Suppress("DEPRECATION") info.versionCode.toString()
    }
    return AppSnapshot(name, info?.versionName.orEmpty(), build)
  }

  /** "samsung sm-a155f": matched by the remote replay switch, the same as the Flutter SDK. */
  fun model(): String = "${Build.MANUFACTURER} ${Build.MODEL}".lowercase(Locale.ROOT)

  fun snapshot(context: Context): DeviceSnapshot {
    val resources = context.resources
    val metrics = resources.displayMetrics
    val density = metrics.density.toDouble().takeIf { it > 0 } ?: 1.0
    val config = resources.configuration
    val locale = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      config.locales.takeIf { !it.isEmpty }?.get(0)
    } else {
      @Suppress("DEPRECATION") config.locale
    } ?: Locale.getDefault()
    return DeviceSnapshot(
      osVersion = osVersionOf(Build.VERSION.RELEASE, Build.VERSION.SDK_INT),
      logicalWidth = metrics.widthPixels / density,
      logicalHeight = metrics.heightPixels / density,
      pixelRatio = density,
      textScaleFactor = config.fontScale.toDouble(),
      locale = locale.toLanguageTag().takeIf { it != "und" }.orEmpty(),
    )
  }
}
