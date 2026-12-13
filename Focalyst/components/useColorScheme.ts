import { useEffect, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

let cachedScheme: 'dark' | 'light' = 'dark';
let hasHydratedScheme = false;

export const useColorScheme = (): 'dark' | 'light' => {
  const [scheme, setScheme] = useState<'dark' | 'light'>(cachedScheme);

  useEffect(() => {
    let mounted = true;
    if (!hasHydratedScheme) {
      AsyncStorage.getItem('darkMode')
        .then((val) => {
          hasHydratedScheme = true;
          const next: 'dark' | 'light' = val === 'false' ? 'light' : 'dark';
          cachedScheme = next;
          if (mounted) setScheme(next);
        })
        .catch(() => {
          hasHydratedScheme = true;
        });
    }

    const sub = DeviceEventEmitter.addListener('themeChanged', (isDark: boolean) => {
      const next: 'dark' | 'light' = isDark ? 'dark' : 'light';
      cachedScheme = next;
      hasHydratedScheme = true;
      if (mounted) setScheme(next);
    });

    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  return scheme;
};
