const { withAndroidStyles, withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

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

  return config;
};

module.exports = withAndroidR8Optimization;
