import DeviceActivity
import ExtensionKit
import FamilyControls
import ManagedSettings
import SwiftUI

extension DeviceActivityReport.Context {
  static let todayMostUsed = Self("todayMostUsed")
  static let weekMostUsed = Self("weekMostUsed")
}

struct MostUsedAppRow: Identifiable {
  let id: Int
  let token: ApplicationToken
  let duration: TimeInterval
}

struct MostUsedReportConfig {
  let totalDuration: TimeInterval
  let updatedAt: Date
  let apps: [MostUsedAppRow]
}

@main
struct FocalystDeviceActivityReport: DeviceActivityReportExtension {
  var body: some DeviceActivityReportScene {
    MostUsedReportScene(context: .todayMostUsed) { config in
      MostUsedAppsReportView(config: config)
    }
    MostUsedReportScene(context: .weekMostUsed) { config in
      MostUsedAppsReportView(config: config)
    }
  }
}

nonisolated struct MostUsedReportScene: DeviceActivityReportScene {
  let context: DeviceActivityReport.Context
  let content: (MostUsedReportConfig) -> MostUsedAppsReportView

  func makeConfiguration(representing data: DeviceActivityResults<DeviceActivityData>) async -> MostUsedReportConfig {
    var durationsByToken: [ApplicationToken: TimeInterval] = [:]
    var latestUpdated: Date?

    for await datum in data {
      let updated = datum.lastUpdatedDate
      if latestUpdated == nil || updated > latestUpdated! {
        latestUpdated = updated
      }
      for await segment in datum.activitySegments {
        for await category in segment.categories {
          for await app in category.applications {
            let seconds = app.totalActivityDuration
            guard seconds > 0, let token = app.application.token else { continue }
            durationsByToken[token, default: 0] += seconds
          }
        }
      }
    }

    let sorted = durationsByToken
      .filter { $0.value >= 60 }
      .sorted { $0.value > $1.value }

    var total: TimeInterval = 0
    var rows: [MostUsedAppRow] = []
    rows.reserveCapacity(sorted.count)
    for (idx, entry) in sorted.enumerated() {
      total += entry.value
      rows.append(MostUsedAppRow(id: idx, token: entry.key, duration: entry.value))
    }

    return MostUsedReportConfig(
      totalDuration: total,
      updatedAt: latestUpdated ?? Date(),
      apps: rows
    )
  }
}

struct MostUsedAppsReportView: View {
  let config: MostUsedReportConfig
  @Environment(\.colorScheme) private var colorScheme

  private var isDark: Bool { colorScheme == .dark }

  private var bgColor: Color {
    isDark
      ? Color(red: 11.0 / 255.0, green: 14.0 / 255.0, blue: 23.0 / 255.0)
      : Color(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0)
  }

  private var surfaceColor: Color {
    isDark
      ? Color(red: 21.0 / 255.0, green: 25.0 / 255.0, blue: 38.0 / 255.0)
      : Color.white
  }

  private var borderColor: Color {
    isDark
      ? Color.white.opacity(0.08)
      : Color(red: 15.0 / 255.0, green: 23.0 / 255.0, blue: 42.0 / 255.0).opacity(0.08)
  }

  private var primaryText: Color {
    isDark
      ? Color.white
      : Color(red: 15.0 / 255.0, green: 23.0 / 255.0, blue: 42.0 / 255.0)
  }

  private var secondaryText: Color {
    isDark
      ? Color(red: 154.0 / 255.0, green: 160.0 / 255.0, blue: 180.0 / 255.0)
      : Color(red: 71.0 / 255.0, green: 85.0 / 255.0, blue: 105.0 / 255.0)
  }

  private var tertiaryText: Color {
    isDark
      ? Color(red: 124.0 / 255.0, green: 130.0 / 255.0, blue: 151.0 / 255.0)
      : Color(red: 100.0 / 255.0, green: 116.0 / 255.0, blue: 139.0 / 255.0)
  }

  var body: some View {
    ScrollView(.vertical, showsIndicators: false) {
      LazyVStack(alignment: .leading, spacing: 0) {
        summaryCard

        if config.apps.isEmpty {
          emptyCard
            .padding(.top, 14)
        } else {
          Text("MOST USED")
            .font(.system(size: 12, weight: .bold))
            .tracking(0.7)
            .foregroundColor(tertiaryText)
            .padding(.top, 18)
            .padding(.bottom, 8)
            .padding(.horizontal, 2)

          mostUsedCard
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 4)
      .padding(.bottom, 28)
    }
    .background(bgColor.ignoresSafeArea())
  }

  private var summaryCard: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        Text("Total Screen Time")
          .font(.system(size: 15, weight: .semibold))
          .foregroundColor(secondaryText)
        Spacer(minLength: 8)
        Text(Self.formatDuration(config.totalDuration))
          .font(.system(size: 24, weight: .heavy))
          .monospacedDigit()
          .foregroundColor(primaryText)
      }

      Text(Self.formatUpdatedAt(config.updatedAt))
        .font(.system(size: 12, weight: .regular))
        .foregroundColor(tertiaryText)
    }
    .padding(16)
    .background(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .fill(surfaceColor)
    )
    .overlay(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .stroke(borderColor, lineWidth: 1)
    )
  }

  private var emptyCard: some View {
    Text("No apps with 1+ minute of usage yet in this window.")
      .font(.system(size: 14, weight: .regular))
      .foregroundColor(secondaryText)
      .multilineTextAlignment(.center)
      .frame(maxWidth: .infinity)
      .padding(.vertical, 22)
      .padding(.horizontal, 18)
      .background(
        RoundedRectangle(cornerRadius: 16, style: .continuous)
          .fill(surfaceColor)
      )
      .overlay(
        RoundedRectangle(cornerRadius: 16, style: .continuous)
          .stroke(borderColor, lineWidth: 1)
      )
  }

  private var mostUsedCard: some View {
    LazyVStack(spacing: 0) {
      ForEach(Array(config.apps.enumerated()), id: \.element.id) { index, item in
        if index > 0 {
          Divider()
            .overlay(borderColor)
            .padding(.leading, 60)
        }

        HStack(spacing: 12) {
          Label(item.token)
            .labelStyle(.iconOnly)
            .scaleEffect(36.0 / 28.0)
            .frame(width: 36, height: 36)
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))

          Label(item.token)
            .labelStyle(.titleOnly)
            .font(.system(size: 15, weight: .semibold))
            .foregroundColor(primaryText)
            .lineLimit(1)
            .truncationMode(.tail)

          Spacer(minLength: 8)

          Text(Self.formatDuration(item.duration))
            .font(.system(size: 14, weight: .semibold))
            .monospacedDigit()
            .foregroundColor(secondaryText)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(minHeight: 56)
      }
    }
    .background(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .fill(surfaceColor)
    )
    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    .overlay(
      RoundedRectangle(cornerRadius: 16, style: .continuous)
        .stroke(borderColor, lineWidth: 1)
    )
  }

  private static func formatDuration(_ seconds: TimeInterval) -> String {
    guard seconds.isFinite, seconds >= 60 else { return "0m" }
    let totalMinutes = Int(seconds / 60)
    if totalMinutes < 60 {
      return "\(totalMinutes)m"
    }
    let hours = totalMinutes / 60
    let minutes = totalMinutes % 60
    return minutes == 0 ? "\(hours)h" : "\(hours)h \(minutes)m"
  }

  private static func formatUpdatedAt(_ date: Date) -> String {
    let timeFormatter = DateFormatter()
    timeFormatter.dateStyle = .none
    timeFormatter.timeStyle = .short
    let timeStr = timeFormatter.string(from: date)

    if Calendar.current.isDateInToday(date) {
      return "Updated today at \(timeStr)"
    }
    let dateFormatter = DateFormatter()
    dateFormatter.setLocalizedDateFormatFromTemplate("MMMd")
    return "Updated \(dateFormatter.string(from: date)) at \(timeStr)"
  }
}
