package online.focalyst

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.RemoteViews
import org.json.JSONObject

abstract class BaseFocalystWidgetProvider(
  private val widgetName: String,
  private val smallLayoutResId: Int,
  private val mediumLayoutResId: Int,
  private val largeLayoutResId: Int,
  private val defaultSize: WidgetSize = WidgetSize.MEDIUM
) : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    val payload = FocalystWidgetsModule.getSnapshotJson(context, widgetName)
    for (appWidgetId in appWidgetIds) {
      renderWidget(context, appWidgetManager, appWidgetId, payload, null)
    }
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle
  ) {
    super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
    val payload = FocalystWidgetsModule.getSnapshotJson(context, widgetName)
    renderWidget(context, appWidgetManager, appWidgetId, payload, newOptions)
  }

  private fun renderWidget(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    payload: JSONObject?,
    overrideOptions: Bundle?
  ) {
    val size = WidgetSizeHelper.resolveSize(appWidgetManager, appWidgetId, overrideOptions, defaultSize)
    val layoutResId = when (size) {
      WidgetSize.SMALL -> smallLayoutResId
      WidgetSize.MEDIUM -> mediumLayoutResId
      WidgetSize.LARGE -> largeLayoutResId
    }
    val views = RemoteViews(context.packageName, layoutResId)
    attachLaunchIntent(context, views, appWidgetId)
    bindViews(context, views, payload, size)
    appWidgetManager.updateAppWidget(appWidgetId, views)
  }

  protected abstract fun bindViews(
    context: Context,
    views: RemoteViews,
    payload: JSONObject?,
    size: WidgetSize
  )

  private fun attachLaunchIntent(context: Context, views: RemoteViews, requestCode: Int) {
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
    val pendingIntent = PendingIntent.getActivity(
      context,
      requestCode,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    views.setOnClickPendingIntent(R.id.widget_root, pendingIntent)
  }
}
