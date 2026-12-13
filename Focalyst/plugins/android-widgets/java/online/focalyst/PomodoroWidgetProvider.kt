package online.focalyst

import android.content.Context
import android.graphics.Color
import android.widget.RemoteViews
import org.json.JSONObject
import java.util.Locale

class PomodoroWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "PomodoroWidget",
  smallLayoutResId = R.layout.widget_pomodoro_small,
  mediumLayoutResId = R.layout.widget_pomodoro_medium,
  largeLayoutResId = R.layout.widget_pomodoro_large,
  defaultSize = WidgetSize.SMALL
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val taskLabel = payload?.optString("taskLabel", "Focus").orEmpty().ifBlank { "Focus" }
    val isRunning = payload?.optBoolean("isRunning", false) ?: false
    val endTimeMs = payload?.optLong("endTimeMs", 0L) ?: 0L
    val durationSecs = payload?.optInt("durationSeconds", 1500) ?: 1500

    val remainingSecs = if (isRunning && endTimeMs > System.currentTimeMillis()) {
      ((endTimeMs - System.currentTimeMillis()) / 1000L).toInt().coerceAtLeast(0)
    } else {
      durationSecs.coerceAtLeast(0)
    }

    val mins = remainingSecs / 60
    val secs = remainingSecs % 60
    val formatted = String.format(Locale.US, "%02d:%02d", mins, secs)

    views.setTextViewText(R.id.pomo_task_label, taskLabel)
    views.setTextViewText(R.id.pomo_status, if (isRunning) "ACTIVE" else "READY")
    views.setTextColor(R.id.pomo_status, Color.parseColor(if (isRunning) "#60A5FA" else "#3781FC"))
    views.setTextViewText(R.id.pomo_timer, formatted)
    views.setTextViewText(R.id.pomo_action_btn, if (isRunning) "End" else "Start")
    views.setTextColor(R.id.pomo_action_btn, Color.parseColor(if (isRunning) "#FFFFFF" else "#090A0F"))
    views.setInt(
      R.id.pomo_action_btn,
      "setBackgroundResource",
      if (isRunning) R.drawable.widget_pomodoro_end_btn else R.drawable.widget_preview_start_btn
    )
  }
}
