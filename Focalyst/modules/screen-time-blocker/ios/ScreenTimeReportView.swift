import ExpoModulesCore
import SwiftUI
import DeviceActivity

final class ScreenTimeReportState: ObservableObject {
  @Published var range: String = "today"
  @Published var isDarkMode: Bool = false
  @Published var refreshNonce: Int = 0
  @Published var todayFilter: DeviceActivityFilter
  @Published var weekFilter: DeviceActivityFilter

  init() {
    let (today, week) = Self.buildFilters()
    self.todayFilter = today
    self.weekFilter = week
  }

  func refreshFilters() {
    let (today, week) = Self.buildFilters()
    todayFilter = today
    weekFilter = week
  }

  private static func buildFilters() -> (DeviceActivityFilter, DeviceActivityFilter) {
    let calendar = Calendar.current
    let now = Date()

    let todayInterval: DateInterval = {
      if let interval = calendar.dateInterval(of: .day, for: now) {
        return interval
      }
      let start = calendar.startOfDay(for: now)
      return DateInterval(start: start, end: max(now, start.addingTimeInterval(1)))
    }()

    let weekInterval: DateInterval = {
      let sixDaysAgo = calendar.date(byAdding: .day, value: -6, to: now) ?? now
      let start = calendar.startOfDay(for: sixDaysAgo)
      return DateInterval(start: start, end: max(now, start.addingTimeInterval(1)))
    }()

    let today = DeviceActivityFilter(
      segment: .daily(during: todayInterval),
      users: .all,
      devices: .init([.iPhone, .iPad])
    )
    let week = DeviceActivityFilter(
      segment: .daily(during: weekInterval),
      users: .all,
      devices: .init([.iPhone, .iPad])
    )
    return (today, week)
  }
}

struct ScreenTimeReportContent: View {
  @ObservedObject var state: ScreenTimeReportState

  private var bgColor: Color {
    state.isDarkMode
      ? Color(red: 11.0 / 255.0, green: 14.0 / 255.0, blue: 23.0 / 255.0)
      : Color(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0)
  }

  private var secondaryText: Color {
    state.isDarkMode
      ? Color(red: 154.0 / 255.0, green: 160.0 / 255.0, blue: 180.0 / 255.0)
      : Color(red: 71.0 / 255.0, green: 85.0 / 255.0, blue: 105.0 / 255.0)
  }

  var body: some View {
    #if targetEnvironment(simulator)
    VStack(spacing: 8) {
      Text("Screen Time reports require a physical iPhone or iPad.")
        .font(.system(size: 14))
        .foregroundColor(.secondary)
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(bgColor)
    #else
    ZStack {
      VStack(spacing: 10) {
        ProgressView()
          .tint(secondaryText)
        Text("Loading Screen Time...")
          .font(.system(size: 13, weight: .medium))
          .foregroundColor(secondaryText)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)

      DeviceActivityReport(DeviceActivityReport.Context("todayMostUsed"), filter: state.todayFilter)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .opacity(state.range == "today" ? 1 : 0)
        .allowsHitTesting(state.range == "today")
        .zIndex(state.range == "today" ? 1 : 0)

      DeviceActivityReport(DeviceActivityReport.Context("weekMostUsed"), filter: state.weekFilter)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .opacity(state.range == "7d" ? 1 : 0)
        .allowsHitTesting(state.range == "7d")
        .zIndex(state.range == "7d" ? 1 : 0)
    }
    .id(state.refreshNonce)
    .preferredColorScheme(state.isDarkMode ? .dark : .light)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(bgColor)
    #endif
  }
}

final class ScreenTimeReportView: ExpoView {
  private let state = ScreenTimeReportState()
  private lazy var host = UIHostingController(rootView: ScreenTimeReportContent(state: state))

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    host.view.translatesAutoresizingMaskIntoConstraints = false
    addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.topAnchor.constraint(equalTo: topAnchor),
      host.view.bottomAnchor.constraint(equalTo: bottomAnchor),
      host.view.leadingAnchor.constraint(equalTo: leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: trailingAnchor)
    ])
    applyAppearance(isDark: false)
  }

  func setRange(_ value: String) {
    let normalized = value == "7d" ? "7d" : "today"
    if state.range != normalized {
      state.range = normalized
    }
  }

  func setIsDarkMode(_ dark: Bool) {
    if state.isDarkMode != dark {
      state.isDarkMode = dark
    }
    applyAppearance(isDark: dark)
  }

  func setRefreshNonce(_ nonce: Int) {
    if state.refreshNonce != nonce {
      state.refreshFilters()
      state.refreshNonce = nonce
    }
  }

  private func applyAppearance(isDark: Bool) {
    let style: UIUserInterfaceStyle = isDark ? .dark : .light
    overrideUserInterfaceStyle = style
    host.overrideUserInterfaceStyle = style
    let uiBg = isDark
      ? UIColor(red: 11.0 / 255.0, green: 14.0 / 255.0, blue: 23.0 / 255.0, alpha: 1.0)
      : UIColor(red: 248.0 / 255.0, green: 250.0 / 255.0, blue: 252.0 / 255.0, alpha: 1.0)
    backgroundColor = uiBg
    host.view.backgroundColor = uiBg
  }
}
