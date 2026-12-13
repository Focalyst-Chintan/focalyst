package online.focalyst

import android.appwidget.AppWidgetManager
import android.os.Bundle

enum class WidgetSize {
  SMALL,
  MEDIUM,
  LARGE
}

object WidgetSizeHelper {
  fun resolveSize(
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    overrideOptions: Bundle? = null,
    defaultSize: WidgetSize = WidgetSize.MEDIUM
  ): WidgetSize {
    val options = overrideOptions ?: appWidgetManager.getAppWidgetOptions(appWidgetId)
    val minWidth = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
    val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
    if (minWidth <= 0 && minHeight <= 0) {
      return defaultSize
    }
    return when {
      minHeight >= 200 -> WidgetSize.LARGE
      minWidth >= 200 -> WidgetSize.MEDIUM
      else -> WidgetSize.SMALL
    }
  }
}
