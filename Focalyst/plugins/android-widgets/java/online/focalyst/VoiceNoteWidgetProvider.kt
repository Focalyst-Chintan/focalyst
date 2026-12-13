package online.focalyst

import android.content.Context
import android.widget.RemoteViews
import org.json.JSONObject

class VoiceNoteWidgetProvider : BaseFocalystWidgetProvider(
  widgetName = "VoiceNoteWidget",
  smallLayoutResId = R.layout.widget_voice_note_small,
  mediumLayoutResId = R.layout.widget_voice_note_medium,
  largeLayoutResId = R.layout.widget_voice_note_large,
  defaultSize = WidgetSize.SMALL
) {
  override fun bindViews(context: Context, views: RemoteViews, payload: JSONObject?, size: WidgetSize) {
    // Static quick-record UI; tap opens Focalyst via BaseFocalystWidgetProvider.
  }
}
