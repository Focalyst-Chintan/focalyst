import { Button, HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  background,
  border,
  buttonStyle,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  truncationMode,
} from '@expo/ui/swift-ui/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { TodoItem, TodoWidgetProps, WidgetEnv } from './types';

const TodoWidget = (rawProps: TodoWidgetProps, env?: WidgetEnv) => {
  'widget';
  // Gallery and placeholder entries arrive without props: show a realistic sample instead.
  const props = {
    title: 'To-Do List',
    tasks: [],
    ...(rawProps as Partial<TodoWidgetProps>),
  };
  const preset = props.preset ?? 'cobalt';
  const isDark = (env?.colorScheme ?? props.systemScheme ?? 'dark') === 'dark';
  const isMedium = env?.widgetFamily === 'systemMedium';
  const isLarge = env?.widgetFamily === 'systemLarge';
  const isExtraLarge = env?.widgetFamily === 'systemExtraLarge';
  const mode = env?.widgetRenderingMode;
  const isAccented = mode === 'accented' || mode === 'vibrant';
  const rgba = (rgb: string, alpha: number) => `rgba(${rgb}, ${alpha})`;
  const fill = 1000;

  // Clear and Tinted render in the accented mode, which keeps only opacity: every fill there is
  // white at a fixed alpha. Colours are rgba() because natively an 8-digit hex reads as RRGGBBAA.
  // The background itself is the widget's containerBackground (FocalystThemeBackground in Swift).
  const makePalette = () => {
    const WHITE = '255, 255, 255';
    const INK = '11, 11, 15';
    if (isAccented) {
      return {
        text: '#FFFFFF',
        taskText: '#FFFFFF',
        secondaryText: rgba(WHITE, 0.6),
        pill: rgba(WHITE, 0.14),
        ghostBg: rgba(WHITE, 0.04),
        ghostBorder: rgba(WHITE, 0.14),
        accent: '#FFFFFF',
      };
    }
    if (preset === 'monochrome') {
      return isDark
        ? {
            text: '#FFFFFF',
            taskText: '#FFFFFF',
            secondaryText: rgba(WHITE, 0.6),
            pill: rgba(WHITE, 0.1),
            ghostBg: rgba(WHITE, 0.025),
            ghostBorder: rgba(WHITE, 0.08),
            accent: '#FFFFFF',
          }
        : {
            text: '#0B0B0F',
            taskText: '#0B0B0F',
            secondaryText: rgba(INK, 0.55),
            pill: rgba(INK, 0.06),
            ghostBg: rgba(INK, 0.025),
            ghostBorder: rgba(INK, 0.08),
            accent: '#0B0B0F',
          };
    }
    if (preset === 'white') {
      return {
        text: '#090A0F',
        taskText: '#1E293B',
        secondaryText: '#475569',
        pill: rgba('9, 10, 15', 0.06),
        ghostBg: rgba('9, 10, 15', 0.025),
        ghostBorder: rgba('9, 10, 15', 0.08),
        accent: '#090A0F',
      };
    }
    const themes: Record<string, { taskText: string; secondaryText: string; accent: string }> = {
      ember: { taskText: '#FFEDD5', secondaryText: '#FDBA74', accent: '#FF5500' },
      cobalt: { taskText: '#E0F2FE', secondaryText: '#93C5FD', accent: '#60A5FA' },
      emerald: { taskText: '#D1FAE5', secondaryText: '#6EE7B7', accent: '#34D399' },
      violet: { taskText: '#EDE9FE', secondaryText: '#C4B5FD', accent: '#A78BFA' },
      crimson: { taskText: '#FFE4E6', secondaryText: '#FDA4AF', accent: '#FB7185' },
      amber: { taskText: '#FEF3C7', secondaryText: '#FDE68A', accent: '#FBBF24' },
    };
    const theme = themes[preset] ?? themes.cobalt;
    return {
      text: '#FFFFFF',
      taskText: theme.taskText,
      secondaryText: theme.secondaryText,
      pill: rgba(WHITE, 0.1),
      ghostBg: rgba(WHITE, 0.025),
      ghostBorder: rgba(WHITE, 0.08),
      accent: theme.accent,
    };
  };

  const p = makePalette();
  const accentable: any[] = isAccented ? [{ $type: 'widgetAccentable', accentable: true }] : [];
  const safeTasks = Array.isArray(props.tasks) ? props.tasks.filter((t) => t && typeof t === 'object') : [];
  const pendingTasks = safeTasks.filter((t) => !t.completed);
  const leftTasks = pendingTasks.slice(0, 3);
  const rightTasks = pendingTasks.slice(3, 6);
  const smallTasks = pendingTasks.slice(0, 3);
  const largeTasks = pendingTasks.slice(0, 8);
  const xlLeftTasks = pendingTasks.slice(0, 6);
  const xlRightTasks = pendingTasks.slice(6, 12);

  const rowHeight = isExtraLarge ? 36 : isLarge ? 34 : 30;
  const rowFontSize = isExtraLarge || isLarge ? 14 : 13;

  const renderTaskPill = (task: TodoItem) => {
    const title = `${task.title ?? ''}`.trim() || 'Task';
    return (
      <Button
        key={task.id}
        target={`todo-${task.id}`}
        modifiers={[buttonStyle('plain')]}
        onPress={() => {
          const realTasks = Array.isArray(rawProps.tasks) ? rawProps.tasks : [];
          const prevCompleted = Array.isArray(rawProps.completedTaskIds) ? rawProps.completedTaskIds : [];
          return {
            ...rawProps,
            lastCompletedTaskId: task.id,
            completedTaskIds: [...prevCompleted, task.id],
            tasks: realTasks.map((t) =>
              t.id === task.id ? { ...t, completed: true } : t
            ),
          };
        }}
      >
        <HStack
          alignment="center"
          spacing={8}
          modifiers={[
            padding({ horizontal: 10, vertical: 5 }),
            background(p.pill),
            cornerRadius(9),
            frame({ maxWidth: fill, height: rowHeight, alignment: 'leading' }),
          ]}
        >
          <Text modifiers={[font({ size: rowFontSize + 1, weight: 'bold' }), foregroundStyle(p.accent), ...accentable]}>
            ○
          </Text>
          <Text
            modifiers={[
              font({ size: rowFontSize, weight: 'medium' }),
              foregroundStyle(p.taskText),
              lineLimit(1),
              truncationMode('tail'),
              ...accentable,
            ]}
          >
            {title}
          </Text>
          <Spacer minLength={0} />
        </HStack>
      </Button>
    );
  };


  return (
    <VStack
      alignment="leading"
      spacing={isExtraLarge ? 12 : isLarge ? 10 : 8}
      modifiers={[
        padding({ all: isExtraLarge ? 16 : isLarge ? 14 : 12 }),
        frame({ maxWidth: fill, maxHeight: fill, alignment: 'topLeading' }),
      ]}
    >
      {/* Fixed Top Header Band */}
      <HStack
        modifiers={[
          padding({ horizontal: 10, vertical: isExtraLarge || isLarge ? 7 : 5 }),
          background(p.pill),
          cornerRadius(9),
          frame({ maxWidth: fill }),
        ]}
      >
        <Text modifiers={[font({ size: isExtraLarge || isLarge ? 14 : 12, weight: 'bold' }), foregroundStyle(p.text), lineLimit(1)]}>
          To-Do List
        </Text>
        <Spacer minLength={4} />
        <Text modifiers={[font({ size: isExtraLarge || isLarge ? 14 : 12, weight: 'bold' }), foregroundStyle(p.accent), ...accentable]}>
          {`${pendingTasks.length}`}
        </Text>
      </HStack>

      {/* Tasks positioned directly below Header Bar */}
      {isExtraLarge ? (
        pendingTasks.length === 0 ? (
          <Text modifiers={[font({ size: 15 }), foregroundStyle(p.secondaryText), frame({ maxWidth: fill, maxHeight: fill, alignment: 'center' })]}>No more tasks</Text>
        ) : (
          <HStack
            alignment="top"
            spacing={12}
            modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
          >
            <VStack
              alignment="leading"
              spacing={9}
              modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
            >
              {xlLeftTasks.map(renderTaskPill)}
            </VStack>
            <VStack
              alignment="leading"
              spacing={9}
              modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
            >
              {xlRightTasks.map(renderTaskPill)}
            </VStack>
          </HStack>
        )
      ) : isLarge ? (
        <VStack
          alignment="leading"
          spacing={8}
          modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
        >
          {largeTasks.map(renderTaskPill)}
          {largeTasks.length === 0 && <Text modifiers={[font({ size: 14 }), foregroundStyle(p.secondaryText), frame({ maxWidth: fill, maxHeight: fill, alignment: 'center' })]}>No more tasks</Text>}
        </VStack>
      ) : isMedium ? (
        <HStack
          alignment="top"
          spacing={8}
          modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
        >
          <VStack
            alignment="leading"
            spacing={8}
            modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
          >
            {leftTasks.map(renderTaskPill)}
          </VStack>
          <VStack
            alignment="leading"
            spacing={8}
            modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
          >
            {rightTasks.map(renderTaskPill)}
          </VStack>
        </HStack>
      ) : (
        <VStack
          alignment="leading"
          spacing={8}
          modifiers={[frame({ maxWidth: fill, alignment: 'topLeading' })]}
        >
          {smallTasks.map(renderTaskPill)}
          {smallTasks.length === 0 && <Text modifiers={[font({ size: 12 }), foregroundStyle(p.secondaryText), frame({ maxWidth: fill, maxHeight: fill, alignment: 'center' })]}>No more tasks</Text>}
        </VStack>
      )}
      <Spacer minLength={0} />
    </VStack>
  );
};

export default safeCreateWidget<TodoWidgetProps>('TodoWidget', TodoWidget, {
  preset: 'cobalt',
  systemScheme: 'dark',
  title: 'To-Do List',
  tasks: [] as TodoItem[],
  completedTaskIds: [] as string[],
});
