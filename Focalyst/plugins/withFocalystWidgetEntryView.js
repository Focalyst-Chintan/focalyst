const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const PLACEHOLDER_VIEW_SWIFT = `
private struct FocalystWidgetPlaceholderView: View {
  let name: String
  @Environment(\\.colorScheme) private var colorScheme
  @Environment(\\.widgetRenderingMode) private var renderingMode

  private var displayTitle: String {
    switch name {
    case "CalendarWidget": return "Calendar & Reminders"
    case "TodoWidget": return "To-Do List"
    case "HeatmapWidget": return "Habit Heatmap"
    case "StreakWidget": return "Habit Streak"
    case "CountdownWidget": return "Day Countdown"
    case "PomodoroWidget": return "Focus Timer"
    case "VoiceNoteWidget": return "Voice Note"
    default: return "Focalyst"
    }
  }

  private var isDark: Bool {
    colorScheme == .dark
  }

  private var adaptiveBackground: Color {
    if renderingMode == .accented || renderingMode == .vibrant {
      return Color.clear
    }
    if isDark {
      return Color(red: 15.0 / 255.0, green: 26.0 / 255.0, blue: 43.0 / 255.0)
    }
    return Color(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0)
  }

  var body: some View {
    let base = VStack(spacing: 6) {
      Text(displayTitle)
        .font(.system(size: 14, weight: .bold))
        .foregroundColor(isDark ? .white : Color(red: 15.0 / 255.0, green: 23.0 / 255.0, blue: 42.0 / 255.0))
        .multilineTextAlignment(.center)
        .lineLimit(2)

      Text("Open Focalyst to sync")
        .font(.system(size: 11, weight: .medium))
        .foregroundColor(isDark ? Color.white.opacity(0.62) : Color(red: 71.0 / 255.0, green: 85.0 / 255.0, blue: 105.0 / 255.0))
        .multilineTextAlignment(.center)
        .lineLimit(2)
    }
    .padding(14)
    .frame(maxWidth: .infinity, maxHeight: .infinity)

    if #available(iOSApplicationExtension 17.0, *) {
      base.containerBackground(for: .widget) {
        adaptiveBackground
      }
    } else {
      base.background(adaptiveBackground)
    }
  }
}
`;

/**
 * Replaces expo-widgets' red error box in EntryView.swift when no layout has been cached yet
 * (e.g. brand-new install before the user opens the app) with a clean Focalyst placeholder view.
 */
function withFocalystWidgetEntryView(config) {
  return withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      const entryViewPath = path.join(
        modConfig.modRequest.projectRoot,
        'node_modules',
        'expo-widgets',
        'ios',
        'Widgets',
        'EntryView.swift'
      );

      if (!fs.existsSync(entryViewPath)) {
        return modConfig;
      }

      let source = fs.readFileSync(entryViewPath, 'utf8');
      if (source.includes('FocalystWidgetPlaceholderView')) {
        return modConfig;
      }

      const redBoxPattern = /WidgetsDynamicView\([^)]*createRedBox\([^)]*\)[^)]*\)/;
      if (redBoxPattern.test(source)) {
        source = source.replace(redBoxPattern, 'FocalystWidgetPlaceholderView(name: entry.name)');
        source = `${source.trimEnd()}\n${PLACEHOLDER_VIEW_SWIFT}`;
        fs.writeFileSync(entryViewPath, source, 'utf8');
      }

      return modConfig;
    },
  ]);
}

module.exports = withFocalystWidgetEntryView;
