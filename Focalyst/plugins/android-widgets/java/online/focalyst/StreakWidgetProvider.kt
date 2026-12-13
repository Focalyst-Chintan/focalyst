package online.focalyst

import android.content.Context
import android.graphics.Color
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

class StreakWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "StreakWidget",
  smallLayoutResId = R.layout.widget_streak_small,
  mediumLayoutResId = R.layout.widget_streak_medium,
  largeLayoutResId = R.layout.widget_streak_large,
  defaultSize = WidgetSize.SMALL
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val habits = payload?.optJSONArray("habits")
    val maxRows = if (size == WidgetSize.SMALL) 3 else 6
    val rowIds = intArrayOf(
      R.id.streak_row_0, R.id.streak_row_1, R.id.streak_row_2,
      R.id.streak_row_3, R.id.streak_row_4, R.id.streak_row_5
    )
    val checkIds = intArrayOf(
      R.id.streak_check_0, R.id.streak_check_1, R.id.streak_check_2,
      R.id.streak_check_3, R.id.streak_check_4, R.id.streak_check_5
    )
    val nameIds = intArrayOf(
      R.id.streak_name_0, R.id.streak_name_1, R.id.streak_name_2,
      R.id.streak_name_3, R.id.streak_name_4, R.id.streak_name_5
    )
    val daysIds = intArrayOf(
      R.id.streak_days_0, R.id.streak_days_1, R.id.streak_days_2,
      R.id.streak_days_3, R.id.streak_days_4, R.id.streak_days_5
    )

    if (habits == null || habits.length() == 0) {
      val fallbackName = payload?.optString("habitName", "").orEmpty().trim()
      val fallbackStreak = payload?.optInt("streakDays", 0) ?: 0
      views.setTextViewText(R.id.streak_count, "0/0")
      if (fallbackName.isNotEmpty()) {
        views.setViewVisibility(R.id.streak_empty, View.GONE)
        views.setViewVisibility(rowIds[0], View.VISIBLE)
        views.setTextViewText(checkIds[0], "○ ")
        views.setTextColor(checkIds[0], Color.parseColor("#3781FC"))
        views.setTextViewText(nameIds[0], fallbackName)
        views.setTextViewText(daysIds[0], "🔥 ${fallbackStreak}d")
        for (i in 1 until maxRows) views.setViewVisibility(rowIds[i], View.GONE)
      } else {
        views.setViewVisibility(R.id.streak_empty, View.VISIBLE)
        for (i in 0 until maxRows) views.setViewVisibility(rowIds[i], View.GONE)
      }
      return
    }

    var completedCount = 0
    for (i in 0 until habits.length()) {
      if (habits.optJSONObject(i)?.optBoolean("completedToday", false) == true) {
        completedCount++
      }
    }
    views.setTextViewText(R.id.streak_count, "$completedCount/${habits.length()}")
    views.setViewVisibility(R.id.streak_empty, View.GONE)

    for (i in 0 until maxRows) {
      val item = habits.optJSONObject(i)
      if (item == null) {
        views.setViewVisibility(rowIds[i], View.GONE)
        continue
      }
      val isDone = item.optBoolean("completedToday", false)
      val name = item.optString("habitName", "Habit").ifBlank { "Habit" }
      val streak = maxOf(0, item.optInt("streakDays", item.optInt("totalDays", 0)))

      views.setViewVisibility(rowIds[i], View.VISIBLE)
      views.setTextViewText(checkIds[i], if (isDone) "✓ " else "○ ")
      views.setTextColor(checkIds[i], Color.parseColor(if (isDone) "#3781FC" else "#94A3B8"))
      views.setTextViewText(nameIds[i], name)
      views.setTextColor(nameIds[i], Color.parseColor(if (isDone) "#FFFFFF" else "#E2E8F0"))
      views.setTextViewText(daysIds[i], "🔥 ${streak}d")
      views.setTextColor(daysIds[i], Color.parseColor(if (isDone) "#3781FC" else "#94A3B8"))
    }
  }
}
