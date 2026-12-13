package online.focalyst

import android.content.Context
import android.widget.RemoteViews
import org.json.JSONObject

class HeatmapWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "HeatmapWidget",
  smallLayoutResId = R.layout.widget_heatmap_small,
  mediumLayoutResId = R.layout.widget_heatmap_medium,
  largeLayoutResId = R.layout.widget_heatmap_large,
  defaultSize = WidgetSize.MEDIUM
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val habits = payload?.optJSONArray("habits")
    val firstHabit = habits?.optJSONObject(0)

    val habitName = payload?.optString("habitName", "").orEmpty().trim()
      .ifEmpty { firstHabit?.optString("habitName", "Habit").orEmpty().ifBlank { "Habit" } }
    val totalDays = payload?.optInt("totalDays", -1)?.takeIf { it >= 0 }
      ?: firstHabit?.optInt("totalDays", 0)
      ?: 0

    views.setTextViewText(R.id.heatmap_habit_name, habitName)
    views.setTextViewText(R.id.heatmap_total_days, "${totalDays}d")

    val grid = payload?.optJSONArray("gridLevels")?.takeIf { it.length() > 0 }
      ?: firstHabit?.optJSONArray("gridLevels")

    val levelDrawables = intArrayOf(
      R.drawable.widget_cell_lvl0,
      R.drawable.widget_cell_lvl1,
      R.drawable.widget_cell_lvl2,
      R.drawable.widget_cell_lvl3,
      R.drawable.widget_cell_lvl4
    )

    val cellIds = intArrayOf(
      R.id.heatmap_cell_0, R.id.heatmap_cell_1, R.id.heatmap_cell_2, R.id.heatmap_cell_3, R.id.heatmap_cell_4, R.id.heatmap_cell_5, R.id.heatmap_cell_6,
      R.id.heatmap_cell_7, R.id.heatmap_cell_8, R.id.heatmap_cell_9, R.id.heatmap_cell_10, R.id.heatmap_cell_11, R.id.heatmap_cell_12, R.id.heatmap_cell_13,
      R.id.heatmap_cell_14, R.id.heatmap_cell_15, R.id.heatmap_cell_16, R.id.heatmap_cell_17, R.id.heatmap_cell_18, R.id.heatmap_cell_19, R.id.heatmap_cell_20,
      R.id.heatmap_cell_21, R.id.heatmap_cell_22, R.id.heatmap_cell_23, R.id.heatmap_cell_24, R.id.heatmap_cell_25, R.id.heatmap_cell_26, R.id.heatmap_cell_27,
      R.id.heatmap_cell_28, R.id.heatmap_cell_29, R.id.heatmap_cell_30, R.id.heatmap_cell_31, R.id.heatmap_cell_32, R.id.heatmap_cell_33, R.id.heatmap_cell_34
    )

    for (i in cellIds.indices) {
      val lvl = (grid?.optInt(i, 0) ?: 0).coerceIn(0, 4)
      views.setInt(cellIds[i], "setBackgroundResource", levelDrawables[lvl])
    }
  }
}
