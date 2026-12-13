package online.focalyst

import android.content.Context
import android.widget.RemoteViews
import org.json.JSONObject
import java.util.Locale

class CountdownWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "CountdownWidget",
  smallLayoutResId = R.layout.widget_countdown_small,
  mediumLayoutResId = R.layout.widget_countdown_medium,
  largeLayoutResId = R.layout.widget_countdown_large,
  defaultSize = WidgetSize.MEDIUM
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val eventTitle = payload?.optString("eventTitle", "").orEmpty().trim().ifEmpty { "Countdown" }
    val dateLabel = payload?.optString("targetDateLabel", "").orEmpty().trim().ifEmpty { "Set target date" }
    val daysLeft = maxOf(0, payload?.optInt("daysLeft", 0) ?: 0)
    val hoursLeft = maxOf(0, payload?.optInt("hoursLeft", 0) ?: 0)
    val minutesLeft = maxOf(0, payload?.optInt("minutesLeft", 0) ?: 0)

    views.setTextViewText(R.id.countdown_title, eventTitle.uppercase(Locale.US))
    views.setTextViewText(R.id.countdown_days, String.format(Locale.US, "%02d", daysLeft))
    views.setTextViewText(R.id.countdown_date_pill, dateLabel)

    if (size != WidgetSize.SMALL) {
      views.setTextViewText(R.id.countdown_summary, "$daysLeft days left")
      views.setTextViewText(R.id.countdown_hours, String.format(Locale.US, "%02d", hoursLeft))
      views.setTextViewText(R.id.countdown_minutes, String.format(Locale.US, "%02d", minutesLeft))
    }
  }
}
