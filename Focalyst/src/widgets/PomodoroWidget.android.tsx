import { Column, Row, Text, Spacer } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, padding, Shapes, size, weight } from '@expo/ui/jetpack-compose/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { PomodoroWidgetProps, WidgetEnv } from './types';

const PomodoroWidget = (props: PomodoroWidgetProps, env?: WidgetEnv) => {
  'widget';
  const scheme = env?.colorScheme ?? props.systemScheme ?? 'dark';
  const isDark = scheme === 'dark';
  const preset = props.preset ?? 'cobalt';

  const cornerRadius = (r: number) => clip(Shapes.RoundedCorner(r));

  const getPalette = () => {
    if (preset === 'white' || (preset === 'monochrome' && !isDark)) {
      return { bg: '#F8FAFC', topGlow: '#E2E8F0', text: '#090A0F', muted: '#475569', startBg: '#090A0F', startText: '#FFFFFF', endBg: '#DC2626', endText: '#FFFFFF' };
    }
    if (preset === 'monochrome') {
      return isDark
        ? { bg: '#090A0F', topGlow: '#181B24', text: '#FFFFFF', muted: '#94A3B8', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' }
        : { bg: '#F8FAFC', topGlow: '#E2E8F0', text: '#090A0F', muted: '#64748B', startBg: '#090A0F', startText: '#FFFFFF', endBg: '#DC2626', endText: '#FFFFFF' };
    }
    const map: Record<string, any> = {
      ember: { bg: '#160804', topGlow: '#6E220D', text: '#FFFFFF', muted: '#FDBA74', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' },
      cobalt: { bg: '#060D1F', topGlow: '#1A3F99', text: '#FFFFFF', muted: '#93C5FD', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' },
      emerald: { bg: '#05140F', topGlow: '#114F3A', text: '#FFFFFF', muted: '#6EE7B7', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' },
      violet: { bg: '#0C061C', topGlow: '#432091', text: '#FFFFFF', muted: '#C4B5FD', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' },
      crimson: { bg: '#190509', topGlow: '#751728', text: '#FFFFFF', muted: '#FDA4AF', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#F43F5E', endText: '#FFFFFF' },
      amber: { bg: '#170F04', topGlow: '#6B420D', text: '#FFFFFF', muted: '#FDE68A', startBg: '#FFFFFF', startText: '#090A0F', endBg: '#EF4444', endText: '#FFFFFF' },
    };
    return map[preset] ?? map.cobalt;
  };

  const p = getPalette();
  const totalSecs = Math.max(0, props.durationSeconds ?? 1500);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const formattedTime = `${mins < 10 ? `0${mins}` : mins}:${secs < 10 ? `0${secs}` : secs}`;

  return (
    <Column modifiers={[fillMaxSize(), background(p.bg), cornerRadius(16), padding(12, 12, 12, 12)]}>
      <Row modifiers={[fillMaxWidth(), background(p.topGlow), cornerRadius(8), padding(8, 5, 8, 5)]}>
        <Text color={p.text} style={{ fontSize: 12, fontWeight: 'bold' }}>
          {props.taskLabel || 'Focus'}
        </Text>
        <Spacer modifiers={[weight(1)]} />
        <Text color={p.muted} style={{ fontSize: 9, fontWeight: 'bold' }}>
          {props.isRunning ? 'ACTIVE' : 'READY'}
        </Text>
      </Row>

      <Spacer modifiers={[weight(1)]} />

      <Text color={p.text} style={{ fontSize: 30, fontWeight: 'bold' }}>
        {formattedTime}
      </Text>

      <Spacer modifiers={[weight(1)]} />

      <Row modifiers={[size(112, 30), background(props.isRunning ? p.endBg : p.startBg), cornerRadius(15), padding(6, 6, 6, 6)]}>
        <Text color={props.isRunning ? p.endText : p.startText} style={{ fontSize: 13, fontWeight: 'bold', textAlign: 'center' }}>
          {props.isRunning ? 'End' : 'Start'}
        </Text>
      </Row>
    </Column>
  );
};

export default safeCreateWidget<PomodoroWidgetProps>('PomodoroWidget', PomodoroWidget, {
  preset: 'cobalt',
  systemScheme: 'dark',
  taskLabel: 'Focus',
  durationSeconds: 1500,
  isRunning: false,
  lastAction: 'none',
});
