import React, { useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Pressable,
  Platform,
  ActionSheetIOS,
  Alert,
  findNodeHandle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { formatShortDate, normalizeYYYYMMDD } from './plan/TaskForm';

interface TaskCardProps {
  item: {
    id: string;
    title: string;
    is_completed: boolean;
    priority?: string;
    due_date?: string | null;
  };
  drag: () => void;
  isActive: boolean;
  isDarkMode?: boolean;
  isUpcoming?: boolean;
  onToggle: (id: string, currentStatus: boolean) => void;
  onEdit: (task: any) => void;
  onDelete: (id: string) => void;
  onMoveToToday?: (task: any) => void;
}

function getPriorityBadgeStyle(priority: string | undefined, isDark: boolean) {
  const normalized = (priority || 'medium').toLowerCase();

  if (normalized === 'high' || normalized === '1') {
    return {
      label: 'High',
      bg: isDark ? 'rgba(239, 68, 68, 0.16)' : '#fee2e2',
      border: isDark ? 'rgba(239, 68, 68, 0.35)' : '#fca5a5',
      text: isDark ? '#f87171' : '#dc2626',
    };
  }

  if (normalized === 'low' || normalized === '3') {
    return {
      label: 'Low',
      bg: isDark ? 'rgba(34, 197, 94, 0.16)' : '#dcfce7',
      border: isDark ? 'rgba(34, 197, 94, 0.35)' : '#86efac',
      text: isDark ? '#4ade80' : '#15803d',
    };
  }

  // Default: Medium
  return {
    label: 'Medium',
    bg: isDark ? 'rgba(59, 130, 246, 0.16)' : '#dbeafe',
    border: isDark ? 'rgba(59, 130, 246, 0.35)' : '#93c5fd',
    text: isDark ? '#60a5fa' : '#1d4ed8',
  };
}

export default function TaskCard({
  item,
  drag,
  isActive,
  isDarkMode = true,
  isUpcoming = false,
  onToggle,
  onEdit,
  onDelete,
  onMoveToToday,
}: TaskCardProps) {
  const optionsTriggerRef = useRef<View>(null);

  const handleOptionsMenu = () => {
    if (Platform.OS === 'ios') {
      const anchor = findNodeHandle(optionsTriggerRef.current) ?? undefined;
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: ['Cancel', 'Edit', 'Delete'],
          destructiveButtonIndex: 2,
          cancelButtonIndex: 0,
          title: item.title,
          anchor,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            onEdit(item);
          } else if (buttonIndex === 2) {
            onDelete(item.id);
          }
        }
      );
    } else {
      Alert.alert(
        item.title,
        'Choose an action',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Edit', onPress: () => onEdit(item) },
          { text: 'Delete', onPress: () => onDelete(item.id), style: 'destructive' },
        ]
      );
    }
  };

  const cardBg = isDarkMode ? '#111521' : '#FFFFFF';
  const textPrimary = isDarkMode ? '#FFFFFF' : '#0A1530';
  const textSecondary = isDarkMode ? '#8E98AD' : '#52607A';
  const borderColor = isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';
  const dragColor = isDarkMode ? '#8E98AD' : '#94a3b8';

  return (
    <View
      style={[
        styles.cardContainer,
        {
          backgroundColor: cardBg,
          borderColor: borderColor,
          borderWidth: 1,
          ...(!isDarkMode ? {
            shadowColor: '#0A1530',
            shadowOpacity: 0.04,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          } : {}),
        },
        isActive && (isDarkMode ? styles.cardActiveDark : styles.cardActiveLight),
      ]}
    >
      {/* Left: Drag handle + Checkbox + Title */}
      <View style={styles.leftGroup}>
        {/* Drag Handle */}
        <Pressable onPressIn={drag} style={styles.dragHandle}>
          <Ionicons color={dragColor} name="reorder-three" size={24} />
        </Pressable>

        {/* Checkbox */}
        <TouchableOpacity
          style={[
            styles.checkbox,
            { backgroundColor: isDarkMode ? '#0B1021' : '#ffffff', borderColor: isDarkMode ? '#222A41' : '#94a3b8' },
            item.is_completed && styles.checkboxChecked,
          ]}
          onPress={() => onToggle(item.id, item.is_completed)}
          activeOpacity={0.7}
        >
          {item.is_completed && (
            <Ionicons name="checkmark" size={14} color="#ffffff" />
          )}
        </TouchableOpacity>

        {/* Text */}
        <View style={styles.titleContainer}>
          <Text
            style={[
              styles.taskText,
              { color: textPrimary },
              item.is_completed && { color: textSecondary, textDecorationLine: 'line-through' },
            ]}
            numberOfLines={1}
          >
            {item.title}
          </Text>
          {(() => {
            const normalizedDue = isUpcoming ? normalizeYYYYMMDD(item.due_date) : null;
            return normalizedDue ? (
              <Text style={[styles.dueDateText, { color: textSecondary }]}>
                {formatShortDate(normalizedDue)}
              </Text>
            ) : null;
          })()}
        </View>
      </View>

      {/* Right: Priority Capsule + Three-Dot Button or -> Today */}
      <View style={styles.rightGroup}>
        {(() => {
          const badge = getPriorityBadgeStyle(item.priority, isDarkMode);
          return (
            <View
              style={[
                styles.priorityCapsule,
                { backgroundColor: badge.bg, borderColor: badge.border },
              ]}
            >
              <Text style={[styles.priorityCapsuleText, { color: badge.text }]}>
                {badge.label}
              </Text>
            </View>
          );
        })()}

        {isUpcoming && onMoveToToday ? (
          <TouchableOpacity
            style={styles.moveToTodayBtn}
            onPress={() => onMoveToToday(item)}
            activeOpacity={0.8}
          >
            <Ionicons name="arrow-forward" size={12} color="#FFFFFF" />
            <Text style={styles.moveToTodayText}>Today</Text>
          </TouchableOpacity>
        ) : (
          <View ref={optionsTriggerRef} collapsable={false}>
            <TouchableOpacity
              style={styles.optionsButton}
              onPress={handleOptionsMenu}
              activeOpacity={0.7}
            >
              <Ionicons name="ellipsis-vertical" size={18} color={textSecondary} />
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dueDateText: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  moveToTodayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1951fc',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  moveToTodayText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  cardContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    padding: 16,
    marginBottom: 12,
    borderRadius: 14,
  },
  cardActiveLight: {
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.16)',
    transform: [{ scale: 1.01 }],
  },
  cardActiveDark: {
    backgroundColor: '#1C2438',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    transform: [{ scale: 1.01 }],
  },
  leftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  dragHandle: {
    marginRight: 10,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  checkboxChecked: {
    backgroundColor: '#1951fc',
    borderColor: '#1951fc',
  },
  titleContainer: {
    flex: 1,
    justifyContent: 'center',
    marginRight: 8,
  },
  taskText: {
    fontSize: 15,
    fontWeight: '600',
  },
  optionsButton: {
    padding: 6,
  },
  rightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priorityCapsule: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priorityCapsuleText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
});
