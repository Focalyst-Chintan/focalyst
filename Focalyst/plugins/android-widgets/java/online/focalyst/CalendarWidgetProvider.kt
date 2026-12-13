package online.focalyst

import android.content.Context
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class CalendarWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "CalendarWidget",
  smallLayoutResId = R.layout.widget_calendar_small,
  mediumLayoutResId = R.layout.widget_calendar_medium,
  largeLayoutResId = R.layout.widget_calendar_large,
  defaultSize = WidgetSize.MEDIUM
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val now = Date()
    val weekday = SimpleDateFormat("EEEE", Locale.US).format(now).uppercase(Locale.US)
    val dayNumber = SimpleDateFormat("d", Locale.US).format(now)

    views.setTextViewText(R.id.cal_weekday, weekday)
    views.setTextViewText(R.id.cal_day, dayNumber)

    val todayEvents = filterActive(payload?.optJSONArray("events"))
    val upcomingEvents = filterActive(payload?.optJSONArray("upcomingEvents"))

    when (size) {
      WidgetSize.SMALL -> bindMainRows(views, todayEvents, 2)
      WidgetSize.MEDIUM -> {
        bindMainRows(views, todayEvents, 2)
        val rightList = (if (todayEvents.size > 2) todayEvents.drop(2) else emptyList()) + upcomingEvents
        bindUpcomingRows(views, rightList)
      }
      WidgetSize.LARGE -> bindMainRows(views, todayEvents + upcomingEvents, 6)
    }
  }

  private fun filterActive(arr: org.json.JSONArray?): List<JSONObject> {
    if (arr == null) return emptyList()
    val list = mutableListOf<JSONObject>()
    for (i in 0 until arr.length()) {
      val item = arr.optJSONObject(i) ?: continue
      if (!item.optBoolean("completed", false)) list.add(item)
    }
    return list
  }

  private fun bindMainRows(views: RemoteViews, events: List<JSONObject>, maxRows: Int) {
    val rowIds = intArrayOf(
      R.id.cal_row_0, R.id.cal_row_1, R.id.cal_row_2,
      R.id.cal_row_3, R.id.cal_row_4, R.id.cal_row_5
    )
    val titleIds = intArrayOf(
      R.id.cal_title_0, R.id.cal_title_1, R.id.cal_title_2,
      R.id.cal_title_3, R.id.cal_title_4, R.id.cal_title_5
    )
    val timeIds = intArrayOf(
      R.id.cal_time_0, R.id.cal_time_1, R.id.cal_time_2,
      R.id.cal_time_3, R.id.cal_time_4, R.id.cal_time_5
    )

    if (events.isEmpty()) {
      views.setViewVisibility(R.id.cal_empty, View.VISIBLE)
      for (i in 0 until maxRows) views.setViewVisibility(rowIds[i], View.GONE)
      return
    }

    views.setViewVisibility(R.id.cal_empty, View.GONE)
    for (i in 0 until maxRows) {
      if (i >= events.size) {
        views.setViewVisibility(rowIds[i], View.GONE)
        continue
      }
      bindEventRow(views, rowIds[i], titleIds[i], timeIds[i], events[i], i == 0)
    }
  }

  private fun bindUpcomingRows(views: RemoteViews, events: List<JSONObject>) {
    val rowIds = intArrayOf(R.id.cal_upcoming_row_0, R.id.cal_upcoming_row_1, R.id.cal_upcoming_row_2)
    val titleIds = intArrayOf(R.id.cal_upcoming_title_0, R.id.cal_upcoming_title_1, R.id.cal_upcoming_title_2)
    val timeIds = intArrayOf(R.id.cal_upcoming_time_0, R.id.cal_upcoming_time_1, R.id.cal_upcoming_time_2)

    if (events.isEmpty()) {
      views.setViewVisibility(R.id.cal_upcoming_empty, View.VISIBLE)
      for (rowId in rowIds) views.setViewVisibility(rowId, View.GONE)
      return
    }

    val header = events[0].optString("dateHeader", "").ifBlank { "UPCOMING" }.uppercase(Locale.US)
    views.setTextViewText(R.id.cal_upcoming_header, header)
    views.setViewVisibility(R.id.cal_upcoming_empty, View.GONE)
    for (i in 0 until 3) {
      if (i >= events.size) {
        views.setViewVisibility(rowIds[i], View.GONE)
        continue
      }
      bindEventRow(views, rowIds[i], titleIds[i], timeIds[i], events[i], false)
    }
  }

  private fun bindEventRow(
    views: RemoteViews,
    rowId: Int,
    titleId: Int,
    timeId: Int,
    ev: JSONObject,
    isPrimary: Boolean
  ) {
    val title = ev.optString("title", "Event").ifBlank { "Event" }
    val timeLabel = ev.optString("timeLabel", "All-day").ifBlank { "All-day" }
    val accentStr = ev.optString("accentColor", "").trim()
    val titleColor = try {
      if (accentStr.isNotEmpty()) Color.parseColor(accentStr)
      else Color.parseColor(if (isPrimary) "#3781FC" else "#E2E8F0")
    } catch (_: Throwable) {
      Color.parseColor(if (isPrimary) "#3781FC" else "#E2E8F0")
    }

    views.setViewVisibility(rowId, View.VISIBLE)
    views.setTextViewText(titleId, "▎ $title")
    views.setTextColor(titleId, titleColor)
    views.setTextViewText(timeId, timeLabel)
  }
}
