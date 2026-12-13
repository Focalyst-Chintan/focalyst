import { Box, Column, Row, Text, Spacer } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, padding, Shapes, size, weight } from '@expo/ui/jetpack-compose/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { BaseWidgetThemeProps, WidgetEnv } from './types';

const VoiceNoteWidget = (rawProps: BaseWidgetThemeProps, env?: WidgetEnv) => {
  'widget';
  const props = rawProps ?? {};
  const preset = props.preset ?? 'emerald';
  const isDark = (env?.colorScheme ?? props.systemScheme ?? 'dark') === 'dark';

  const cornerRadius = (r: number) => clip(Shapes.RoundedCorner(r));
  const circle = () => clip(Shapes.Circle);

  const getColors = () => {
    if (preset === 'white') {
      return { bg: '#F8FAFC', band: 'rgba(9, 10, 15, 0.06)', text: '#090A0F' };
    }
    if (preset === 'monochrome') {
      return {
        bg: isDark ? '#090A0F' : '#F8FAFC',
        band: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(11, 11, 15, 0.06)',
        text: isDark ? '#FFFFFF' : '#0B0B0F',
      };
    }
    return { bg: '#08090C', band: 'rgba(255, 255, 255, 0.1)', text: '#FFFFFF' };
  };

  const colors = getColors();
  const red = '#EF4444';

  return (
    <Column modifiers={[fillMaxSize(), background(colors.bg), cornerRadius(16), padding(12, 12, 12, 12)]}>
      <Row modifiers={[fillMaxWidth(), background(colors.band), cornerRadius(8), padding(8, 5, 8, 5)]}>
        <Text color={colors.text} style={{ fontSize: 12, fontWeight: 'bold' }}>
          Voice Note
        </Text>
      </Row>

      <Spacer modifiers={[weight(1)]} />

      <Row modifiers={[fillMaxWidth(), padding(4, 0, 4, 0)]}>
        <Box
          modifiers={[
            size(34, 34),
            background('rgba(239, 68, 68, 0.2)'),
            circle(),
            padding(9, 9, 9, 9),
          ]}
        >
          <Box modifiers={[fillMaxSize(), background(red), circle()]} />
        </Box>

        <Column modifiers={[padding(8, 0, 0, 0)]}>
          <Text color={colors.text} style={{ fontSize: 14, fontWeight: 'bold' }}>
            Start
          </Text>
          <Text color={colors.text} style={{ fontSize: 14, fontWeight: 'bold' }}>
            recording
          </Text>
        </Column>
      </Row>

      <Spacer modifiers={[weight(1)]} />
    </Column>
  );
};

export default safeCreateWidget('VoiceNoteWidget', VoiceNoteWidget, {
  preset: 'emerald',
  systemScheme: 'dark',
});
