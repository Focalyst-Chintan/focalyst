const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withFinalizedMod,
  withMainApplication,
} = require('expo/config-plugins');

const WIDGET_SPECS = [
  { name: 'StreakWidget', provider: 'StreakWidgetProvider', resourcePrefix: 'streak_widget' },
  { name: 'HeatmapWidget', provider: 'HeatmapWidgetProvider', resourcePrefix: 'heatmap_widget' },
  { name: 'TodoWidget', provider: 'TodoWidgetProvider', resourcePrefix: 'todo_widget' },
  { name: 'CountdownWidget', provider: 'CountdownWidgetProvider', resourcePrefix: 'countdown_widget' },
  { name: 'VoiceNoteWidget', provider: 'VoiceNoteWidgetProvider', resourcePrefix: 'voice_note_widget' },
  { name: 'PomodoroWidget', provider: 'PomodoroWidgetProvider', resourcePrefix: 'pomodoro_widget' },
  { name: 'CalendarWidget', provider: 'CalendarWidgetProvider', resourcePrefix: 'calendar_widget' },
];

const EXPO_WIDGETS_NAME_METADATA = 'expo.modules.widgets.NAME';
const EXPO_WIDGETS_INTERACTION_ACTION = 'expo.modules.widgets.ACTION_WIDGET_INTERACTION';

function copyDirFiles(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiles(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function createWidgetReceiver(widget) {
  return {
    $: {
      'android:name': `.${widget.provider}`,
      'android:exported': 'true',
      'android:label': `@string/${widget.resourcePrefix}_display_name`,
    },
    'intent-filter': [
      {
        action: [
          { $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } },
          { $: { 'android:name': EXPO_WIDGETS_INTERACTION_ACTION } },
        ],
      },
    ],
    'meta-data': [
      {
        $: {
          'android:name': 'android.appwidget.provider',
          'android:resource': `@xml/${widget.resourcePrefix}_info`,
        },
      },
      {
        $: {
          'android:name': EXPO_WIDGETS_NAME_METADATA,
          'android:value': widget.name,
        },
      },
    ],
  };
}

const withFocalystAndroidWidgets = (config) => {
  config = withFinalizedMod(config, [
    'android',
    async (mod) => {
      const templateRoot = path.join(mod.modRequest.projectRoot, 'plugins', 'android-widgets');
      const androidMain = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main');

      copyDirFiles(
        path.join(templateRoot, 'java', 'online', 'focalyst'),
        path.join(androidMain, 'java', 'online', 'focalyst')
      );
      copyDirFiles(path.join(templateRoot, 'res', 'xml'), path.join(androidMain, 'res', 'xml'));
      copyDirFiles(path.join(templateRoot, 'res', 'layout'), path.join(androidMain, 'res', 'layout'));
      copyDirFiles(path.join(templateRoot, 'res', 'drawable'), path.join(androidMain, 'res', 'drawable'));
      copyDirFiles(path.join(templateRoot, 'res', 'raw'), path.join(androidMain, 'res', 'raw'));

      return mod;
    },
  ]);

  config = withAndroidManifest(config, (mod) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const receivers = mainApplication.receiver ?? [];
    const widgetProviderNames = new Set(WIDGET_SPECS.map((w) => `.${w.provider}`));

    const filteredReceivers = receivers.filter((receiver) => {
      const name = receiver?.$?.['android:name'];
      if (name && widgetProviderNames.has(name)) return false;
      const hasExpoWidgetsMeta = receiver?.['meta-data']?.some(
        (m) => m?.$?.['android:name'] === EXPO_WIDGETS_NAME_METADATA
      );
      return !hasExpoWidgetsMeta;
    });

    mainApplication.receiver = [
      ...filteredReceivers,
      ...WIDGET_SPECS.map(createWidgetReceiver),
    ];

    return mod;
  });

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('FocalystWidgetsPackage()')) {
      const target = 'PackageList(this).packages.apply {';
      if (contents.includes(target)) {
        contents = contents.replace(
          target,
          `${target}\n          add(FocalystWidgetsPackage())`
        );
      }
      mod.modResults.contents = contents;
    }
    return mod;
  });

  return config;
};

module.exports = withFocalystAndroidWidgets;
