import { Column, Row, Text, Spacer } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, padding, Shapes, weight } from '@expo/ui/jetpack-compose/modifiers';
import { safeCreateWidget } from './safeCreateWidget';
import type { TodoItem, TodoWidgetProps, WidgetEnv } from './types';

const TodoWidget = (props: TodoWidgetProps, env?: WidgetEnv) => {
  'widget';
  const scheme = env?.colorScheme ?? props.systemScheme ?? 'dark';
  const isDark = scheme === 'dark';
  const preset = props.preset ?? 'cobalt';

  const cornerRadius = (r: number) => clip(Shapes.RoundedCorner(r));

  const getPalette = () => {
    if (preset === 'white' || (preset === 'monochrome' && !isDark)) {
      return { bg: '#F8FAFC', headerBand: '#E2E8F0', rowBg: '#FFFFFF', text: '#090A0F', taskText: '#1E293B', muted: '#475569', badge: '#090A0F' };
    }
    if (preset === 'monochrome') {
      return { bg: '#090A0F', headerBand: '#161922', rowBg: '#12151E', text: '#FFFFFF', taskText: '#E2E8F0', muted: '#94A3B8', badge: '#FFFFFF' };
    }
    const map: Record<string, any> = {
      ember: { bg: '#160804', headerBand: '#4A180A', rowBg: '#260E07', text: '#FFFFFF', taskText: '#FFEDD5', muted: '#FDBA74', badge: '#FF5500' },
      cobalt: { bg: '#060D1F', headerBand: '#132E6E', rowBg: '#0C1938', text: '#FFFFFF', taskText: '#E0F2FE', muted: '#93C5FD', badge: '#60A5FA' },
      emerald: { bg: '#05140F', headerBand: '#0D3B2B', rowBg: '#09241B', text: '#FFFFFF', taskText: '#D1FAE5', muted: '#6EE7B7', badge: '#34D399' },
      violet: { bg: '#0C061C', headerBand: '#31176B', rowBg: '#160C30', text: '#FFFFFF', taskText: '#EDE9FE', muted: '#C4B5FD', badge: '#A78BFA' },
      crimson: { bg: '#190509', headerBand: '#54111D', rowBg: '#2B0910', text: '#FFFFFF', taskText: '#FFE4E6', muted: '#FDA4AF', badge: '#FB7185' },
      amber: { bg: '#170F04', headerBand: '#4F310A', rowBg: '#291B07', text: '#FFFFFF', taskText: '#FEF3C7', muted: '#FDE68A', badge: '#FBBF24' },
    };
    return map[preset] ?? map.cobalt;
  };

  const p = getPalette();
  const safeTasks = Array.isArray(props.tasks) ? props.tasks : [];
  const pendingTasks = safeTasks.filter((t) => !t.completed);
  const tasksToDisplay = pendingTasks.slice(0, 3);

  return (
    <Column
      modifiers={[
        fillMaxSize(),
        background(p.bg),
        cornerRadius(16),
        padding(12, 12, 12, 12),
      ]}
    >
      {/* Header Bar */}
      <Row
        modifiers={[
          fillMaxWidth(),
          background(p.headerBand),
          cornerRadius(8),
          padding(8, 5, 8, 5),
        ]}
      >
        <Text color={p.text} style={{ fontSize: 12, fontWeight: 'bold' }}>
          To-Do List
        </Text>
        <Spacer modifiers={[weight(1)]} />
        <Text color={p.badge} style={{ fontSize: 12, fontWeight: 'bold' }}>
          {`${pendingTasks.length}`}
        </Text>
      </Row>

      <Column modifiers={[fillMaxWidth(), padding(0, 4, 0, 0)]}>
        {tasksToDisplay.length === 0 ? (
          <Text color={p.muted} style={{ fontSize: 11, fontStyle: 'italic' }}>
            No pending tasks
          </Text>
        ) : (
          tasksToDisplay.map((task) => {
            const title = `${task.title ?? ''}`.trim() || 'Task';
            return (
              <Row
                key={task.id}
                modifiers={[
                  fillMaxWidth(),
                  background(p.headerBand),
                  cornerRadius(8),
                  padding(8, 5, 8, 5),
                ]}
              >
                <Text color={p.badge} style={{ fontSize: 13, fontWeight: 'bold' }}>
                  ○{' '}
                </Text>
                <Text color={p.taskText} style={{ fontSize: 12, fontWeight: '500' }}>
                  {title}
                </Text>
              </Row>
            );
          })
        )}
      </Column>
    </Column>
  );
};

export default safeCreateWidget<TodoWidgetProps>('TodoWidget', TodoWidget, {
  preset: 'cobalt',
  systemScheme: 'dark',
  title: 'To-Do List',
  tasks: [] as TodoItem[],
  completedTaskIds: [],
});
