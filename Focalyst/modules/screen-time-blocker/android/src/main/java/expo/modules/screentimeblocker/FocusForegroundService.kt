package expo.modules.screentimeblocker

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Keeps blocking alive while Focalyst is closed: shows the ongoing countdown, ends temporary
 * unlocks (with a 30-second warning), advances phases, and notices if Accessibility is turned off.
 */
class FocusForegroundService : Service() {
  companion object {
    private const val TAG = "ScreenTimeBlocker"
    const val SESSION_CHANNEL = "focalyst_session"
    const val ALERTS_CHANNEL = "focalyst_alerts"
    private const val ONGOING_NOTIFICATION_ID = 4101
    private const val PERMISSION_ALERT_ID = 4102
    private const val UNLOCK_ALERT_BASE_ID = 4200
    private const val TICK_MS = 500L
    private const val NOTIFICATION_EVERY_TICKS = 2
    private const val PERMISSION_CHECK_EVERY_TICKS = 10
    private const val UNLOCK_WARNING_MS = 30_000L
    private const val ATTEMPT_DEBOUNCE_MS = 1500L
    private const val LAUNCH_DEBOUNCE_MS = 800L
    private const val CACHE_REFRESH_MS = 30_000L
    private const val INITIAL_USAGE_LOOKBACK_MS = 60_000L
    private const val BOUNDARY_OVERLAP_MS = 1_000L

    fun start(context: Context): Boolean {
      return try {
        ContextCompat.startForegroundService(context, Intent(context, FocusForegroundService::class.java))
        true
      } catch (e: Exception) {
        // Android 12+ refuses background starts; the next foreground call to the module retries.
        Log.e(TAG, "Could not start FocusForegroundService: ${e.message}", e)
        false
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, FocusForegroundService::class.java))
    }

    fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      manager.createNotificationChannel(
        NotificationChannel(SESSION_CHANNEL, "Focus session", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Shows the time left while apps are blocked."
          setShowBadge(false)
          setSound(null, null)
          enableVibration(false)
        }
      )
      manager.createNotificationChannel(
        NotificationChannel(ALERTS_CHANNEL, "Blocking alerts", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Tells you when an unlocked app is about to lock again, or blocking stops working."
        }
      )
    }

    private fun unlockAlertId(packageName: String) = UNLOCK_ALERT_BASE_ID + (packageName.hashCode() and 0xFFF)

    fun formatClock(remainingMs: Long): String {
      val totalSeconds = ((remainingMs.coerceAtLeast(0L) + 999L) / 1000L)
      return "%02d:%02d".format(totalSeconds / 60, totalSeconds % 60)
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var ticks = 0
  private var running = false

  private var lastQueryTimeMs = 0L
  private var trackedForegroundPkg: String? = null
  private var lastAttemptPackage: String? = null
  private var lastAttemptAt = 0L
  private var lastLaunchPackage: String? = null
  private var lastLaunchAt = 0L

  private var cachedKeyboards: Set<String> = emptySet()
  private var cachedLauncher: String? = null
  private var cachedDialer: String? = null
  private var cacheRefreshedAt = 0L

  private val ticker = object : Runnable {
    override fun run() {
      tick()
      if (running) handler.postDelayed(this, TICK_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureChannels(this)
    refreshSystemCaches()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // startForeground must run on every start, even one we immediately stop.
    startInForeground(buildOngoingNotification(System.currentTimeMillis()))
    BlockerSharedPrefs.advanceIfNeeded(this)
    Log.i(TAG, "FocusForegroundService started; active=${BlockerSharedPrefs.hasAnyBlock(this)} blockedCount=${BlockerSharedPrefs.blockedPackages(this).size}")
    if (!BlockerSharedPrefs.hasAnyBlock(this)) {
      shutdown()
      return START_NOT_STICKY
    }
    seedForegroundPackage()
    running = true
    handler.removeCallbacks(ticker)
    handler.post(ticker)
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    handler.removeCallbacks(ticker)
    super.onDestroy()
  }

  private fun startInForeground(notification: Notification) {
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else {
      0
    }
    ServiceCompat.startForeground(this, ONGOING_NOTIFICATION_ID, notification, type)
  }

  private fun shutdown() {
    running = false
    handler.removeCallbacks(ticker)
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  // MARK: Ticker

  private fun tick() {
    val now = System.currentTimeMillis()
    BlockerSharedPrefs.advanceIfNeeded(this, now)
    if (!BlockerSharedPrefs.hasAnyBlock(this)) {
      shutdown()
      return
    }
    pollForegroundApp(now)
    checkTemporaryUnlocks(now)
    ticks++
    if (ticks % PERMISSION_CHECK_EVERY_TICKS == 0) checkBlockingPermissions()
    if (ticks % NOTIFICATION_EVERY_TICKS == 0) {
      notifySafely(ONGOING_NOTIFICATION_ID, buildOngoingNotification(now))
    }
  }

  private fun refreshSystemCaches() {
    val elapsed = SystemClock.elapsedRealtime()
    if (elapsed - cacheRefreshedAt > CACHE_REFRESH_MS || cacheRefreshedAt == 0L) {
      cachedKeyboards = AppUsageHelper.enabledKeyboardPackages(this)
      cachedLauncher = AppUsageHelper.defaultLauncherPackage(this)
      cachedDialer = AppUsageHelper.defaultDialerPackage(this)
      cacheRefreshedAt = elapsed
    }
  }

  private fun seedForegroundPackage() {
    val now = System.currentTimeMillis()
    if (AppUsageHelper.hasUsageAccess(this)) {
      refreshSystemCaches()
      trackedForegroundPkg = AppUsageHelper.getLatestForegroundPackage(
        this,
        now - INITIAL_USAGE_LOOKBACK_MS,
        now,
        cachedKeyboards,
        fallbackToUsageStats = true
      )
    }
    lastQueryTimeMs = now
  }

  private fun pollForegroundApp(now: Long) {
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
    if (pm != null && !pm.isInteractive) return
    if (!AppUsageHelper.hasUsageAccess(this)) return

    refreshSystemCaches()
    val startMs = if (lastQueryTimeMs > 0L) {
      (lastQueryTimeMs - BOUNDARY_OVERLAP_MS).coerceAtLeast(0L)
    } else {
      now - INITIAL_USAGE_LOOKBACK_MS
    }
    val latest = AppUsageHelper.getLatestForegroundPackage(this, startMs, now, cachedKeyboards)
    if (latest != null) {
      trackedForegroundPkg = latest
    }
    lastQueryTimeMs = now

    val pkg = trackedForegroundPkg ?: return
    if (pkg == packageName || pkg == "com.android.settings" || pkg == cachedLauncher || pkg == cachedDialer) {
      return
    }
    if (!BlockerSharedPrefs.shouldBlock(this, pkg, now)) return

    val elapsed = SystemClock.elapsedRealtime()
    if (pkg != lastAttemptPackage || elapsed - lastAttemptAt > ATTEMPT_DEBOUNCE_MS) {
      BlockerSharedPrefs.recordAttempt(this, pkg, AppUsageHelper.appLabel(this, pkg))
      lastAttemptPackage = pkg
      lastAttemptAt = elapsed
    }
    if (pkg != lastLaunchPackage || elapsed - lastLaunchAt > LAUNCH_DEBOUNCE_MS) {
      lastLaunchPackage = pkg
      lastLaunchAt = elapsed
      ShieldActivity.launch(this, pkg)
    }
  }

  private fun checkTemporaryUnlocks(now: Long) {
    val warned = BlockerSharedPrefs.warnedPackages(this)
    for ((pkg, expiresAt) in BlockerSharedPrefs.tempUnlockedPackages(this)) {
      val left = expiresAt - now
      if (left <= 0L) {
        BlockerSharedPrefs.removeTempUnlock(this, pkg)
        NotificationManagerCompat.from(this).cancel(unlockAlertId(pkg))
        val activePkg = trackedForegroundPkg ?: AppBlockerAccessibilityService.lastForegroundPackage
        if (activePkg == pkg && BlockerSharedPrefs.shouldBlock(this, pkg, now)) {
          ShieldActivity.launch(this, pkg)
        }
      } else if (left <= UNLOCK_WARNING_MS && pkg !in warned) {
        BlockerSharedPrefs.markWarned(this, pkg)
        val label = AppUsageHelper.appLabel(this, pkg)
        notifySafely(unlockAlertId(pkg), buildAlert("$label locks again in 30 seconds.", null, openAppIntent()))
      }
    }
  }

  private fun checkBlockingPermissions() {
    val canBlock = AppUsageHelper.canBlockApps(this)
    val session = BlockerSharedPrefs.session(this)
    if (!canBlock && session.isSessionActive && !session.permissionLost) {
      BlockerSharedPrefs.setPermissionLost(this, true)
      BlockerSharedPrefs.updateLog(this) { it.put("interrupted", true) }
      val settingsIntent = when {
        !AppUsageHelper.hasUsageAccess(this) -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !AppUsageHelper.hasOverlayPermission(this) ->
          Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:$packageName"))
        else -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
      }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val fix = PendingIntent.getActivity(
        this,
        PERMISSION_ALERT_ID,
        settingsIntent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      notifySafely(PERMISSION_ALERT_ID, buildAlert("Blocking is off", "Blocking permissions were turned off. Tap to fix.", fix))
    }
  }

  // MARK: Notifications

  private fun buildOngoingNotification(now: Long): Notification {
    val session = BlockerSharedPrefs.session(this)
    val enforcement = BlockerSharedPrefs.activeEnforcement(this, now)
    val title = when {
      session.isSessionActive && session.isPausedOpen -> "Focus session paused"
      enforcement != null -> "Focus session running · ${formatClock(enforcement.opensAt - now)} left"
      session.isSessionActive && session.isBreakPhase -> "Break · ${formatClock(session.phaseEndTimestamp - now)} left"
      else -> "Focus session running"
    }
    return NotificationCompat.Builder(this, SESSION_CHANNEL)
      .setSmallIcon(R.drawable.stb_ic_notification)
      .setContentTitle(title)
      .setContentIntent(openAppIntent())
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  private fun buildAlert(title: String, body: String?, contentIntent: PendingIntent?): Notification =
    NotificationCompat.Builder(this, ALERTS_CHANNEL)
      .setSmallIcon(R.drawable.stb_ic_notification)
      .setContentTitle(title)
      .apply { if (body != null) setContentText(body) }
      .setContentIntent(contentIntent)
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .build()

  private fun openAppIntent(): PendingIntent? {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    return PendingIntent.getActivity(
      this,
      ONGOING_NOTIFICATION_ID,
      launch,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
  }

  /** POST_NOTIFICATIONS may be denied on Android 13+; the service keeps running either way. */
  @SuppressLint("MissingPermission")
  private fun notifySafely(id: Int, notification: Notification) {
    val manager = NotificationManagerCompat.from(this)
    if (!manager.areNotificationsEnabled()) return
    try {
      manager.notify(id, notification)
    } catch (e: SecurityException) {
      Log.w(TAG, "Notification $id not posted: ${e.message}")
    }
  }
}
