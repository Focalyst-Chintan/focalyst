package online.focalyst

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

class TodoWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "TodoWidget",
  smallLayoutResId = R.layout.widget_todo_small,
  mediumLayoutResId = R.layout.widget_todo_medium,
  largeLayoutResId = R.layout.widget_todo_large,
  defaultSize = WidgetSize.MEDIUM
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    val headerTitle = payload?.optString("title", "To-Do List").orEmpty().ifBlank { "To-Do List" }
    views.setTextViewText(R.id.todo_header_title, headerTitle)

    val rawTasks = payload?.optJSONArray("tasks")
    val pendingTasks = mutableListOf<JSONObject>()
    if (rawTasks != null) {
      for (i in 0 until rawTasks.length()) {
        val task = rawTasks.optJSONObject(i) ?: continue
        if (!task.optBoolean("completed", false)) pendingTasks.add(task)
      }
    }

    views.setTextViewText(R.id.todo_count, "${pendingTasks.size}")

    val maxRows = if (size == WidgetSize.SMALL) 3 else 6
    val rowIds = intArrayOf(
      R.id.todo_row_0, R.id.todo_row_1, R.id.todo_row_2,
      R.id.todo_row_3, R.id.todo_row_4, R.id.todo_row_5
    )
    val titleIds = intArrayOf(
      R.id.todo_title_0, R.id.todo_title_1, R.id.todo_title_2,
      R.id.todo_title_3, R.id.todo_title_4, R.id.todo_title_5
    )

    if (pendingTasks.isEmpty()) {
      views.setViewVisibility(R.id.todo_empty, View.VISIBLE)
      for (i in 0 until maxRows) views.setViewVisibility(rowIds[i], View.GONE)
      return
    }

    views.setViewVisibility(R.id.todo_empty, View.GONE)
    for (i in 0 until maxRows) {
      if (i >= pendingTasks.size) {
        views.setViewVisibility(rowIds[i], View.GONE)
        continue
      }
      val taskTitle = pendingTasks[i].optString("title", "Task").trim().ifEmpty { "Task" }
      views.setViewVisibility(rowIds[i], View.VISIBLE)
      views.setTextViewText(titleIds[i], taskTitle)
    }
  }
}
