import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatShortDate, normalizeYYYYMMDD } from '../plan/TaskForm';

export type FocusTaskOption = {
  id: string;
  title: string;
  due_date?: string | null;
  priority?: string | null;
};

export type TaskPickerModalProps = {
  visible: boolean;
  tasks: FocusTaskOption[];
  loading: boolean;
  selectedTaskId: string | null;
  isDarkMode: boolean;
  onSelect: (task: FocusTaskOption | null) => void;
  onClose: () => void;
};

function formatMeta(task: FocusTaskOption): string | null {
  const parts: string[] = [];
  const normalizedDue = normalizeYYYYMMDD(task.due_date);
  if (normalizedDue) {
    parts.push(formatShortDate(normalizedDue));
  }
  if (task.priority && task.priority.toLowerCase() !== 'none') {
    const label = task.priority.charAt(0).toUpperCase() + task.priority.slice(1).toLowerCase();
    parts.push(`${label} priority`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function TaskPickerModal({
  visible,
  tasks,
  loading,
  selectedTaskId,
  isDarkMode,
  onSelect,
  onClose,
}: TaskPickerModalProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const sheetWidth = Math.min(screenWidth, 540);
  const maxListHeight = Math.min(screenHeight * 0.52, 420);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            {
              width: sheetWidth,
              paddingBottom: Math.max(insets.bottom, 20) + 8,
              backgroundColor: isDarkMode ? '#0E121D' : '#FFFFFF',
              borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0',
            },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: isDarkMode ? 'rgba(255,255,255,0.18)' : '#CBD5E1' }]} />
          </View>

          <View style={styles.header}>
            <Text style={[styles.title, { color: isDarkMode ? '#FFFFFF' : '#0A1530' }]}>Focus Task</Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={[
                styles.closeBtn,
                { backgroundColor: isDarkMode ? 'rgba(255,255,255,0.06)' : '#F1F5F9' },
              ]}
            >
              <Ionicons name="close" size={18} color={isDarkMode ? '#94A3B8' : '#475569'} />
            </Pressable>
          </View>

          {/* Clear selection option */}
          <Pressable
            onPress={() => {
              onSelect(null);
              onClose();
            }}
            style={({ pressed }) => [
              styles.row,
              styles.noneRow,
              {
                backgroundColor:
                  selectedTaskId === null
                    ? isDarkMode
                      ? 'rgba(55, 129, 252, 0.14)'
                      : 'rgba(25, 81, 252, 0.08)'
                    : isDarkMode
                    ? '#121624'
                    : '#F8FAFC',
                borderColor:
                  selectedTaskId === null
                    ? '#3781fc'
                    : isDarkMode
                    ? 'rgba(255, 255, 255, 0.06)'
                    : '#E2E8F0',
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <View style={styles.rowTextCol}>
              <Text
                numberOfLines={1}
                style={[styles.rowTitle, { color: isDarkMode ? '#FFFFFF' : '#0A1530' }]}
              >
                No task (General focus)
              </Text>
            </View>
            {selectedTaskId === null && <Ionicons name="checkmark-circle" size={20} color="#3781fc" />}
          </Pressable>

          {loading && tasks.length === 0 ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator size="small" color="#3781fc" />
            </View>
          ) : tasks.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="checkmark-done-outline" size={24} color={isDarkMode ? '#64748B' : '#94A3B8'} />
              <Text style={[styles.emptyText, { color: isDarkMode ? '#8E95A9' : '#64748B' }]}>
                No pending tasks found
              </Text>
            </View>
          ) : (
            <FlatList
              data={tasks}
              keyExtractor={(item) => String(item.id)}
              style={{ maxHeight: maxListHeight }}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              windowSize={5}
              removeClippedSubviews={true}
              renderItem={({ item }) => {
                const isSelected = selectedTaskId === item.id;
                const meta = formatMeta(item);
                return (
                  <Pressable
                    onPress={() => {
                      onSelect(item);
                      onClose();
                    }}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        backgroundColor: isSelected
                          ? isDarkMode
                            ? 'rgba(55, 129, 252, 0.14)'
                            : 'rgba(25, 81, 252, 0.08)'
                          : isDarkMode
                          ? '#121624'
                          : '#F8FAFC',
                        borderColor: isSelected
                          ? '#3781fc'
                          : isDarkMode
                          ? 'rgba(255, 255, 255, 0.06)'
                          : '#E2E8F0',
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                  >
                    <View style={styles.rowTextCol}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowTitle, { color: isDarkMode ? '#FFFFFF' : '#0A1530' }]}
                      >
                        {item.title}
                      </Text>
                      {meta ? (
                        <Text
                          numberOfLines={1}
                          style={[styles.rowMeta, { color: isDarkMode ? '#8E95A9' : '#64748B' }]}
                        >
                          {meta}
                        </Text>
                      ) : null}
                    </View>
                    {isSelected && <Ionicons name="checkmark-circle" size={20} color="#3781fc" />}
                  </Pressable>
                );
              }}
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 12, 0.68)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: 10,
    paddingHorizontal: 20,
  },
  handleWrap: {
    alignItems: 'center',
    marginBottom: 8,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    marginBottom: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noneRow: {
    marginBottom: 10,
  },
  listContent: {
    gap: 8,
    paddingBottom: 6,
  },
  row: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowTextCol: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 14,
    fontWeight: '500',
  },
});
