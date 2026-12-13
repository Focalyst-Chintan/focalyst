import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { background, cornerRadius, font, foregroundStyle, frame, padding } from '@expo/ui/swift-ui/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { CountdownWidgetProps, WidgetEnv } from './types';

const CountdownWidget = (rawProps: CountdownWidgetProps, env?: WidgetEnv) => {
  'widget';
  // Gallery and placeholder entries arrive without props: show a realistic sample instead.
  const props = {
    eventTitle: 'Audit',
    targetDateLabel: '01/12/2026',
    daysLeft: 35,
    hoursLeft: 5,
    minutesLeft: 58,
    ...(rawProps as Partial<CountdownWidgetProps>),
  };
  const preset = props.preset ?? 'emerald';
  const isDark = (env?.colorScheme ?? props.systemScheme ?? 'dark') === 'dark';
  const isLarge = env?.widgetFamily === 'systemLarge';
  const mode = env?.widgetRenderingMode;
  const isAccented = mode === 'accented' || mode === 'vibrant';
  const rgba = (rgb: string, alpha: number) => `rgba(${rgb}, ${alpha})`;

  // Clear and Tinted render in the accented mode, which keeps only opacity: every fill there is
  // white at a fixed alpha. Colours are rgba() because natively an 8-digit hex reads as RRGGBBAA.
  // The background itself is the widget's containerBackground (FocalystThemeBackground in Swift).
  const makePalette = () => {
    const WHITE = '255, 255, 255';
    const INK = '11, 11, 15';
    if (isAccented) {
      return { text: '#FFFFFF', secondaryText: rgba(WHITE, 0.6), pill: rgba(WHITE, 0.14), accent: '#FFFFFF' };
    }
    if (preset === 'monochrome') {
      return isDark
        ? { text: '#FFFFFF', secondaryText: rgba(WHITE, 0.6), pill: rgba(WHITE, 0.1), accent: '#FFFFFF' }
        : { text: '#0B0B0F', secondaryText: rgba(INK, 0.55), pill: rgba(INK, 0.06), accent: '#0B0B0F' };
    }
    if (preset === 'white') {
      return { text: '#090A0F', secondaryText: '#475569', pill: rgba('9, 10, 15', 0.06), accent: '#0F172A' };
    }
    const themes: Record<string, { secondaryText: string; accent: string }> = {
      ember: { secondaryText: '#FDBA74', accent: '#FF6B2B' },
      cobalt: { secondaryText: '#93C5FD', accent: '#60A5FA' },
      emerald: { secondaryText: '#6EE7B7', accent: '#34D399' },
      violet: { secondaryText: '#C4B5FD', accent: '#A78BFA' },
      crimson: { secondaryText: '#FDA4AF', accent: '#FB7185' },
      amber: { secondaryText: '#FDE68A', accent: '#FBBF24' },
    };
    const theme = themes[preset] ?? themes.emerald;
    return { text: '#FFFFFF', secondaryText: theme.secondaryText, pill: rgba(WHITE, 0.1), accent: theme.accent };
  };

  const p = makePalette();
  const accentable: any[] = isAccented ? [{ $type: 'widgetAccentable', accentable: true }] : [];
  // Whole, non-negative numbers only: a past date or bad value never prints "0-3" or NaN.
  const whole = (n: unknown) => Math.max(0, Math.floor(Number(n) || 0));
  const pad = (n: unknown) => {
    const v = whole(n);
    return v < 10 ? `0${v}` : `${v}`;
  };

  const titleText = (typeof props.eventTitle === 'string' && props.eventTitle.trim().length > 0
    ? props.eventTitle
    : 'Countdown'
  ).toUpperCase();

  const units = [
    { label: 'DAYS', value: pad(props.daysLeft ?? 0) },
    { label: 'HRS', value: pad(props.hoursLeft ?? 0) },
    { label: 'MINS', value: pad(props.minutesLeft ?? 0) },
  ];

  return (
    <VStack modifiers={[padding({ all: isLarge ? 18 : 10 })]}>
      <VStack modifiers={[padding({ horizontal: isLarge ? 14 : 8, vertical: isLarge ? 10 : 5 }), background(p.pill), cornerRadius(isLarge ? 12 : 8)]}>
        <HStack>
          <Text modifiers={[font({ size: isLarge ? 13 : 10, weight: 'bold' }), foregroundStyle(p.secondaryText)]}>
            {titleText}
          </Text>
          <Spacer />
        </HStack>
        <HStack>
          <Text modifiers={[font({ size: isLarge ? 22 : 13, weight: 'bold' }), foregroundStyle(p.text)]}>
            {`${whole(props.daysLeft)} days left`}
          </Text>
          <Spacer />
        </HStack>
      </VStack>

      <Spacer />

      <HStack spacing={isLarge ? 12 : 6}>
        {units.map((u) => (
          <VStack
            key={u.label}
            modifiers={[
              frame({ width: isLarge ? 82 : 38, height: isLarge ? 74 : 34 }),
              background(p.pill),
              cornerRadius(isLarge ? 14 : 7),
            ]}
          >
            <Text modifiers={[font({ size: isLarge ? 28 : 13, weight: 'bold' }), foregroundStyle(p.text), ...accentable]}>
              {u.value}
            </Text>
            <Text modifiers={[font({ size: isLarge ? 11 : 7, weight: 'bold' }), foregroundStyle(p.secondaryText)]}>
              {u.label}
            </Text>
          </VStack>
        ))}
      </HStack>

      <Spacer />

      <HStack>
        <Spacer />
        <HStack modifiers={[padding({ horizontal: isLarge ? 12 : 7, vertical: isLarge ? 5 : 2.5 }), background(p.pill), cornerRadius(isLarge ? 9 : 6)]}>
          <Text modifiers={[font({ size: isLarge ? 12 : 9, weight: 'bold' }), foregroundStyle(p.accent), ...accentable]}>
            {props.targetDateLabel}
          </Text>
        </HStack>
      </HStack>
    </VStack>
  );
};

export default safeCreateWidget('CountdownWidget', CountdownWidget, {
  preset: 'emerald',
  systemScheme: 'dark',
  eventTitle: 'Audit',
  targetDateLabel: '01/12/2026',
  daysLeft: 35,
  hoursLeft: 5,
  minutesLeft: 58,
});
