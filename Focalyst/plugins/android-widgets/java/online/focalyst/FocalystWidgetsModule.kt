package online.focalyst

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject

class FocalystWidgetsModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FocalystWidgets"

  @ReactMethod
  fun updateSnapshot(widgetName: String, jsonPayload: String) {
    val context = reactApplicationContext.applicationContext
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(widgetName, jsonPayload)
      .apply()

    val providerClass = WIDGET_PROVIDERS[widgetName] ?: return
    refreshProvider(context, providerClass)
  }

  @ReactMethod
  fun reloadAllWidgets() {
    val context = reactApplicationContext.applicationContext
    for (providerClass in WIDGET_PROVIDERS.values) {
      refreshProvider(context, providerClass)
    }
  }

  private fun refreshProvider(
    context: Context,
    providerClass: Class<out BaseFocalystWidgetProvider>
  ) {
    val appWidgetManager = AppWidgetManager.getInstance(context)
    val componentName = ComponentName(context, providerClass)
    val appWidgetIds = appWidgetManager.getAppWidgetIds(componentName)
    if (appWidgetIds.isEmpty()) return

    try {
      val provider = providerClass.getDeclaredConstructor().newInstance()
      provider.onUpdate(context, appWidgetManager, appWidgetIds)
    } catch (_: Throwable) {
    }

    val intent = Intent(context, providerClass).apply {
      action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
      putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, appWidgetIds)
    }
    context.sendBroadcast(intent)
  }

  companion object {
    const val PREFS_NAME = "focalyst_widgets"

    private val WIDGET_PROVIDERS: Map<String, Class<out BaseFocalystWidgetProvider>> = mapOf(
      "StreakWidget" to StreakWidgetProvider::class.java,
      "HeatmapWidget" to HeatmapWidgetProvider::class.java,
      "TodoWidget" to TodoWidgetProvider::class.java,
      "CountdownWidget" to CountdownWidgetProvider::class.java,
      "VoiceNoteWidget" to VoiceNoteWidgetProvider::class.java,
      "PomodoroWidget" to PomodoroWidgetProvider::class.java,
      "CalendarWidget" to CalendarWidgetProvider::class.java
    )

    fun getSnapshotJson(context: Context, widgetName: String): JSONObject? {
      val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(widgetName, null) ?: return null
      return try {
        JSONObject(raw)
      } catch (_: Throwable) {
        null
      }
    }
  }
}
