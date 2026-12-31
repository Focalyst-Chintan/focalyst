const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAndroidStyles,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('expo/config-plugins');

const ASYNC_STORAGE_PROGUARD_RULES = [
  '# AsyncStorage (preserve SQLite RKStorage & native module under R8 fullMode)',
  '-keep class com.reactnativecommunity.asyncstorage.** { *; }',
  '-keepclassmembers class com.reactnativecommunity.asyncstorage.** { *; }',
].join('\n');

function upsertGradleProperty(props, key, value) {
  const existing = props.find((item) => item.type === 'property' && item.key === key);
  if (existing) {
    existing.value = value;
  } else {
    props.push({ type: 'property', key, value });
  }
}

const withAndroidR8Optimization = (config) => {
  config = withGradleProperties(config, (mod) => {
    upsertGradleProperty(mod.modResults, 'android.r8.optimizedResourceShrinking', 'true');
    upsertGradleProperty(mod.modResults, 'android.enableMinifyInReleaseBuilds', 'true');
    upsertGradleProperty(mod.modResults, 'android.enableShrinkResourcesInReleaseBuilds', 'true');
    upsertGradleProperty(mod.modResults, 'android.enableR8.fullMode', 'true');
    return mod;
  });

  // Disable Android Auto Backup so stale RKStorage / auth tokens are never restored across updates
  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults?.manifest?.application?.[0];
    if (app && app.$) {
      app.$['android:allowBackup'] = 'false';
    }
    return mod;
  });

  config = withAndroidStyles(config, (mod) => {
    const styles = mod.modResults.resources?.style ?? [];
    for (const style of styles) {
      if (style.$?.name === 'AppTheme' && Array.isArray(style.item)) {
        style.item = style.item.filter(
          (item) =>
            item.$?.name !== 'android:statusBarColor' &&
            item.$?.name !== 'android:navigationBarColor'
        );
      }
    }
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language === 'groovy') {
      mod.modResults.contents = mod.modResults.contents.replace(
        /getDefaultProguardFile\(["']proguard-android\.txt["']\)/g,
        'getDefaultProguardFile("proguard-android-optimize.txt")'
      );
    }
    return mod;
  });

  // Ensure AsyncStorage keep rules survive `expo prebuild` in proguard-rules.pro
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const proguardPath = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro'
      );
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, 'utf8');
        if (!current.includes('com.reactnativecommunity.asyncstorage.**')) {
          fs.writeFileSync(
            proguardPath,
            `${current.trimEnd()}\n\n${ASYNC_STORAGE_PROGUARD_RULES}\n`,
            'utf8'
          );
        }
      }
      return mod;
    },
  ]);

  return config;
};

module.exports = withAndroidR8Optimization;
