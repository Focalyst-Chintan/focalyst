import { Box, Column, Row, Text, Spacer } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, padding, Shapes, size, weight } from '@expo/ui/jetpack-compose/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { CountdownWidgetProps, WidgetEnv } from './types';

const CountdownWidget = (props: CountdownWidgetProps, env?: WidgetEnv) => {
  'widget';
  const scheme = env?.colorScheme ?? props.systemScheme ?? 'dark';
  const isDark = scheme === 'dark';
  const preset = props.preset ?? 'emerald';

  const cornerRadius = (r: number) => clip(Shapes.RoundedCorner(r));

  const getPalette = () => {
    if (preset === 'white' || (preset === 'monochrome' && !isDark)) {
      return { bg: '#F8FAFC', glowBand: '#E2E8F0', card: '#FFFFFF', text: '#090A0F', muted: '#475569', accent: '#0F172A' };
    }
    if (preset === 'monochrome') {
      return { bg: '#090A0F', glowBand: '#181B24', card: '#141720', text: '#FFFFFF', muted: '#94A3B8', accent: '#FFFFFF' };
    }
    const map: Record<string, any> = {
      ember: { bg: '#160804', glowBand: '#5E1E0C', card: '#2B1007', text: '#FFFFFF', muted: '#FDBA74', accent: '#FF6B2B' },
      cobalt: { bg: '#060D1F', glowBand: '#153480', card: '#0F204A', text: '#FFFFFF', muted: '#93C5FD', accent: '#60A5FA' },
      emerald: { bg: '#05140F', glowBand: '#0F4230', card: '#0B2B20', text: '#FFFFFF', muted: '#6EE7B7', accent: '#34D399' },
      violet: { bg: '#0C061C', glowBand: '#37197A', card: '#1A0D3B', text: '#FFFFFF', muted: '#C4B5FD', accent: '#A78BFA' },
      crimson: { bg: '#190509', glowBand: '#631321', card: '#300A12', text: '#FFFFFF', muted: '#FDA4AF', accent: '#FB7185' },
      amber: { bg: '#170F04', glowBand: '#59370B', card: '#2E1E08', text: '#FFFFFF', muted: '#FDE68A', accent: '#FBBF24' },
    };
    return map[preset] ?? map.emerald;
  };

  const p = getPalette();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

  const titleText = (props.eventTitle && props.eventTitle.trim().length > 0
    ? props.eventTitle
    : 'Countdown'
  ).toUpperCase();

  const units = [
    { label: 'DAYS', value: pad(props.daysLeft ?? 0) },
    { label: 'HRS', value: pad(props.hoursLeft ?? 0) },
    { label: 'MINS', value: pad(props.minutesLeft ?? 0) },
  ];

  return (
    <Column modifiers={[fillMaxSize(), background(p.bg), cornerRadius(16), padding(11, 11, 11, 11)]}>
      <Column modifiers={[fillMaxWidth(), background(p.glowBand), cornerRadius(8), padding(8, 5, 8, 5)]}>
        <Text color={p.muted} style={{ fontSize: 9, fontWeight: 'bold' }}>
          {titleText}
        </Text>
        <Text color={p.text} style={{ fontSize: 13, fontWeight: 'bold' }}>
          {`${props.daysLeft ?? 0} days left`}
        </Text>
      </Column>

      <Spacer modifiers={[weight(1)]} />

      <Row modifiers={[fillMaxWidth()]}>
        <Spacer modifiers={[weight(1)]} />
        {units.map((u) => (
          <Column
            key={u.label}
            modifiers={[
              size(44, 36),
              background(p.card),
              cornerRadius(7),
              padding(2, 2, 2, 2),
            ]}
          >
            <Text color={p.text} style={{ fontSize: 13, fontWeight: 'bold', textAlign: 'center' }}>
              {u.value}
            </Text>
            <Text color={p.muted} style={{ fontSize: 7, fontWeight: 'bold', textAlign: 'center' }}>
              {u.label}
            </Text>
          </Column>
        ))}
        <Spacer modifiers={[weight(1)]} />
      </Row>

      <Spacer modifiers={[weight(1)]} />

      <Row modifiers={[fillMaxWidth()]}>
        <Spacer modifiers={[weight(1)]} />
        <Box modifiers={[background(p.card), cornerRadius(6), padding(7, 3, 7, 3)]}>
          <Text color={p.accent} style={{ fontSize: 9, fontWeight: 'bold' }}>
            {props.targetDateLabel}
          </Text>
        </Box>
      </Row>
    </Column>
  );
};

export default safeCreateWidget<CountdownWidgetProps>('CountdownWidget', CountdownWidget, {
  preset: 'emerald',
  systemScheme: 'dark',
  eventTitle: 'Audit',
  targetDateLabel: '01/12/2026',
  daysLeft: 35,
  hoursLeft: 5,
  minutesLeft: 58,
});
