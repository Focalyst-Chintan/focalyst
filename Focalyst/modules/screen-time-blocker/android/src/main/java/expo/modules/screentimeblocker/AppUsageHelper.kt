package expo.modules.screentimeblocker

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.telecom.TelecomManager
import android.text.TextUtils
import android.view.inputmethod.InputMethodManager
import java.io.File
import java.io.FileOutputStream
import java.util.Calendar

data class InstalledApp(
  val packageName: String,
  val appName: String,
  val iconUri: String?,
  val avgDailyMinutes: Int,
  val formattedUsage: String,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "packageName" to packageName,
    "appName" to appName,
    "iconUri" to iconUri,
    "avgDailyMinutes" to avgDailyMinutes,
    "formattedUsage" to formattedUsage,
  )
}

object AppUsageHelper {
  private const val ICON_SIZE_PX = 120
  private const val USAGE_WINDOW_DAYS = 7
  private const val MOST_USED_COUNT = 8
  private const val DAY_MS = 24 * 60 * 60 * 1000L
  private const val MIN_VISIBLE_USAGE_MS = 60_000L

  private const val EVENT_ACTIVITY_RESUMED = 1
  private const val EVENT_ACTIVITY_PAUSED = 2
  private const val EVENT_SCREEN_NON_INTERACTIVE = 16
  private const val EVENT_ACTIVITY_STOPPED = 23
  private const val EVENT_DEVICE_SHUTDOWN = 26

  private val PACKAGE_INSTALLERS = setOf(
    "com.android.packageinstaller",
    "com.google.android.packageinstaller",
  )

  /** System surfaces that must never be blocked, whatever the user picks. */
  val ALWAYS_EXCLUDED = setOf("com.android.settings", "com.android.systemui")

  // MARK: Permissions

  fun hasUsageAccess(context: Context): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return if (mode == AppOpsManager.MODE_DEFAULT) {
      context.checkCallingOrSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      mode == AppOpsManager.MODE_ALLOWED
    }
  }

  fun isAccessibilityServiceEnabled(context: Context): Boolean {
    val enabled = Settings.Secure.getString(
      context.contentResolver,
      Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
    ) ?: return false
    val expected = ComponentName(context, AppBlockerAccessibilityService::class.java)
    val splitter = TextUtils.SimpleStringSplitter(':')
    splitter.setString(enabled)
    return splitter.any { ComponentName.unflattenFromString(it) == expected }
  }

  fun hasOverlayPermission(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

  fun isPaymentSafeReady(context: Context): Boolean =
    hasUsageAccess(context) && hasOverlayPermission(context)

  fun canBlockApps(context: Context): Boolean =
    isPaymentSafeReady(context) || isAccessibilityServiceEnabled(context)

  fun enabledKeyboardPackages(context: Context): Set<String> {
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    return imm?.enabledInputMethodList?.map { it.packageName }?.toSet() ?: emptySet()
  }

  /**
   * Scans UsageEvents between [startTimeMs] and [endTimeMs] for the most recent foreground
   * activity resume event, ignoring System UI and enabled IME keyboards.
   */
  fun getLatestForegroundPackage(
    context: Context,
    startTimeMs: Long,
    endTimeMs: Long,
    keyboards: Set<String> = enabledKeyboardPackages(context),
    fallbackToUsageStats: Boolean = false,
  ): String? {
    if (!hasUsageAccess(context) || endTimeMs <= startTimeMs) return null
    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
    return try {
      val events = usm.queryEvents(startTimeMs, endTimeMs)
      var latestPkg: String? = null
      var latestTime = Long.MIN_VALUE
      if (events != null) {
        val event = UsageEvents.Event()
        val resumedType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          UsageEvents.Event.ACTIVITY_RESUMED
        } else {
          @Suppress("DEPRECATION")
          UsageEvents.Event.MOVE_TO_FOREGROUND
        }
        while (events.hasNextEvent()) {
          events.getNextEvent(event)
          val isResume = event.eventType == resumedType ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
              @Suppress("DEPRECATION")
              event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND)
          if (!isResume) continue
          val pkg = event.packageName ?: continue
          if (pkg == "com.android.systemui" || pkg in keyboards) continue
          if (event.timeStamp >= latestTime) {
            latestTime = event.timeStamp
            latestPkg = pkg
          }
        }
      }
      if (latestPkg != null || !fallbackToUsageStats) return latestPkg
      usm.queryUsageStats(UsageStatsManager.INTERVAL_BEST, startTimeMs, endTimeMs)
        ?.asSequence()
        ?.filter { stats ->
          val pkg = stats.packageName
          stats.lastTimeUsed > 0L && pkg != null && pkg != "com.android.systemui" && pkg !in keyboards
        }
        ?.maxByOrNull { it.lastTimeUsed }
        ?.packageName
    } catch (_: Exception) {
      null
    }
  }

  // MARK: Installed apps

  fun defaultLauncherPackage(context: Context): String? {
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return context.packageManager
      .resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
      ?.activityInfo
      ?.packageName
      // "android" is the chooser shown when no default launcher is set.
      ?.takeIf { it != "android" }
  }

  fun defaultDialerPackage(context: Context): String? = try {
    (context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager)?.defaultDialerPackage
  } catch (_: Exception) {
    null
  }

  fun excludedPackages(context: Context): Set<String> =
    ALWAYS_EXCLUDED + listOfNotNull(context.packageName, defaultDialerPackage(context), defaultLauncherPackage(context))

  fun appLabel(context: Context, packageName: String): String = try {
    val pm = context.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
  } catch (_: Exception) {
    packageName
  }

  fun appIcon(context: Context, packageName: String): Drawable? = try {
    context.packageManager.getApplicationIcon(packageName)
  } catch (_: Exception) {
    null
  }

  /** `{ mostUsed: top 8 by daily usage, allApps: every launchable app A–Z }`. */
  fun getInstalledAppsWithUsage(context: Context): Map<String, List<Map<String, Any?>>> {
    val pm = context.packageManager
    val excluded = excludedPackages(context)
    val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val activities = pm.queryIntentActivities(launcherIntent, 0)
    val usage = averageDailyMinutes(context)

    val apps = activities
      .distinctBy { it.activityInfo.packageName }
      .filter { it.activityInfo.packageName !in excluded }
      .map { info ->
        val pkg = info.activityInfo.packageName
        val minutes = usage[pkg] ?: 0
        InstalledApp(
          packageName = pkg,
          appName = info.loadLabel(pm).toString(),
          iconUri = cachedIconUri(context, pkg) { info.loadIcon(pm) },
          avgDailyMinutes = minutes,
          formattedUsage = formatUsage(minutes),
        )
      }

    val mostUsed = apps
      .filter { it.avgDailyMinutes > 0 }
      .sortedByDescending { it.avgDailyMinutes }
      .take(MOST_USED_COUNT)
    val allApps = apps.sortedBy { it.appName.lowercase() }

    return mapOf(
      "mostUsed" to mostUsed.map { it.toMap() },
      "allApps" to allApps.map { it.toMap() },
    )
  }

  /**
   * Per-device foreground screen time breakdown for `"today"` (since local midnight) or `"7d"`
   * (last 7 local calendar days inclusive). Reconstructs foreground intervals from UsageEvents so
   * intra-app Activity transitions aren't double-counted and screen-off sleep isn't included.
   */
  fun getScreenTimeUsageDetails(context: Context, range: String): Map<String, Any?> {
    val normalizedRange = if (range == "7d") "7d" else "today"
    if (!hasUsageAccess(context)) {
      return mapOf(
        "hasPermission" to false,
        "range" to normalizedRange,
        "totalDurationMs" to 0L,
        "updatedAtMs" to System.currentTimeMillis(),
        "apps" to emptyList<Map<String, Any?>>(),
      )
    }

    val now = System.currentTimeMillis()
    val cal = Calendar.getInstance().apply {
      timeInMillis = now
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (normalizedRange == "7d") {
        add(Calendar.DAY_OF_YEAR, -6)
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
    }
    val startMs = cal.timeInMillis
    val endMs = maxOf(now, startMs)

    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
    val durations = mutableMapOf<String, Long>()
    var eventCount = 0
    var earliestEventMs = Long.MAX_VALUE

    if (usm != null && endMs > startMs) {
      val activeActivities = mutableMapOf<String, MutableSet<String>>()
      val packageStartMs = mutableMapOf<String, Long>()

      fun flushAllOpen(atMs: Long) {
        for ((openPkg, start) in packageStartMs) {
          val delta = (atMs - start).coerceAtLeast(0L)
          if (delta > 0L) {
            durations[openPkg] = (durations[openPkg] ?: 0L) + delta
          }
        }
        packageStartMs.clear()
        activeActivities.clear()
      }

      try {
        val events = usm.queryEvents(startMs, endMs)
        if (events != null) {
          val event = UsageEvents.Event()
          while (events.hasNextEvent()) {
            events.getNextEvent(event)
            eventCount++
            if (event.timeStamp < earliestEventMs) {
              earliestEventMs = event.timeStamp
            }
            val ts = event.timeStamp.coerceIn(startMs, endMs)
            when (event.eventType) {
              EVENT_SCREEN_NON_INTERACTIVE, EVENT_DEVICE_SHUTDOWN -> {
                flushAllOpen(ts)
              }
              EVENT_ACTIVITY_RESUMED -> {
                val pkg = event.packageName ?: continue
                val key = event.className ?: "_default"
                val set = activeActivities.getOrPut(pkg) { mutableSetOf() }
                if (set.isEmpty()) {
                  packageStartMs[pkg] = ts
                }
                set.add(key)
              }
              EVENT_ACTIVITY_PAUSED, EVENT_ACTIVITY_STOPPED -> {
                val pkg = event.packageName ?: continue
                val set = activeActivities[pkg] ?: continue
                val cls = event.className
                if (cls == null) {
                  set.clear()
                } else {
                  set.remove(cls)
                }
                if (set.isEmpty()) {
                  activeActivities.remove(pkg)
                  val start = packageStartMs.remove(pkg)
                  if (start != null) {
                    val delta = (ts - start).coerceAtLeast(0L)
                    if (delta > 0L) {
                      durations[pkg] = (durations[pkg] ?: 0L) + delta
                    }
                  }
                }
              }
            }
          }
        }
      } catch (_: Exception) {
        // Fall through safely if OEM UsageEvents throws
      }

      val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      if (powerManager?.isInteractive == true) {
        flushAllOpen(endMs)
      } else {
        packageStartMs.clear()
        activeActivities.clear()
      }

      // 7-day OEM retention safeguard: if UsageEvents didn't cover the full 7-day window, fall back
      // to aggregated daily buckets within [startMs, endMs].
      if (normalizedRange == "7d" && (eventCount == 0 || earliestEventMs > startMs + DAY_MS)) {
        try {
          val dailyBuckets = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startMs, endMs)
          if (dailyBuckets != null) {
            val fallbackDurations = mutableMapOf<String, Long>()
            for (bucket in dailyBuckets) {
              val pkg = bucket.packageName ?: continue
              val fg = bucket.totalTimeInForeground
              if (fg > 0L && bucket.lastTimeStamp >= startMs && bucket.firstTimeStamp <= endMs) {
                fallbackDurations[pkg] = (fallbackDurations[pkg] ?: 0L) + fg
              }
            }
            if (eventCount == 0 || fallbackDurations.isNotEmpty()) {
              durations.clear()
              durations.putAll(fallbackDurations)
            }
          }
        } catch (_: Exception) {
          // Keep reconstructed event durations if queryUsageStats throws
        }
      }
    }

    val pm = context.packageManager
    val excluded = buildSet {
      add("com.android.systemui")
      defaultLauncherPackage(context)?.let { add(it) }
      addAll(PACKAGE_INSTALLERS)
      addAll(enabledKeyboardPackages(context))
    }

    val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    val launchableByPkg = pm.queryIntentActivities(launcherIntent, 0)
      .distinctBy { it.activityInfo.packageName }
      .associateBy { it.activityInfo.packageName }

    val filteredEntries = durations.entries
      .asSequence()
      .filter { (pkg, ms) -> ms >= MIN_VISIBLE_USAGE_MS && pkg !in excluded && pkg in launchableByPkg }
      .sortedByDescending { it.value }
      .toList()

    var totalDurationMs = 0L
    val apps = filteredEntries.map { (pkg, durationMs) ->
      totalDurationMs += durationMs
      val info = launchableByPkg.getValue(pkg)
      mapOf<String, Any?>(
        "packageName" to pkg,
        "appName" to info.loadLabel(pm).toString(),
        "durationMs" to durationMs,
        "iconUri" to cachedIconUri(context, pkg) { info.loadIcon(pm) },
      )
    }

    return mapOf(
      "hasPermission" to true,
      "range" to normalizedRange,
      "totalDurationMs" to totalDurationMs,
      "updatedAtMs" to System.currentTimeMillis(),
      "apps" to apps,
    )
  }

  /** Average foreground minutes per day over the last 7 days, or empty without Usage Access. */
  private fun averageDailyMinutes(context: Context): Map<String, Int> {
    if (!hasUsageAccess(context)) return emptyMap()
    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return emptyMap()
    val now = System.currentTimeMillis()
    return try {
      usm.queryAndAggregateUsageStats(now - USAGE_WINDOW_DAYS * DAY_MS, now)
        .mapValues { (_, stats) -> (stats.totalTimeInForeground / USAGE_WINDOW_DAYS / 60_000L).toInt() }
    } catch (_: Exception) {
      emptyMap()
    }
  }

  fun formatUsage(minutes: Int): String {
    if (minutes <= 0) return ""
    val h = minutes / 60
    val m = minutes % 60
    return when {
      h > 0 && m > 0 -> "${h}h ${m}m a day"
      h > 0 -> "${h}h a day"
      else -> "${m}m a day"
    }
  }

  // MARK: Icon cache

  private fun cachedIconUri(context: Context, packageName: String, loadIcon: () -> Drawable?): String? {
    val dir = File(context.cacheDir, "app_icons").apply { mkdirs() }
    val file = File(dir, "$packageName.png")
    if (file.exists() && file.length() > 0) return "file://${file.absolutePath}"
    val drawable = try {
      loadIcon()
    } catch (_: Exception) {
      null
    } ?: return null
    return try {
      val bitmap = drawableToBitmap(drawable, ICON_SIZE_PX)
      FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
      bitmap.recycle()
      "file://${file.absolutePath}"
    } catch (_: Exception) {
      file.delete()
      null
    }
  }

  fun drawableToBitmap(drawable: Drawable, size: Int): Bitmap {
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    drawable.setBounds(0, 0, size, size)
    drawable.draw(canvas)
    return bitmap
  }
}
