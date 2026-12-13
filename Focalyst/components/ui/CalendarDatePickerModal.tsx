import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

interface CalendarDatePickerModalProps {
  visible: boolean;
  mode: 'start' | 'end';
  startDate: string;
  endDate: string;
  isDarkMode?: boolean;
  onCancel: () => void;
  onSelectDate: (formattedDate: string) => void;
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseLocalDateString(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  let day: number;
  let month: number;
  let year: number;

  const ddmmyyyy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  const yyyymmdd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);

  if (ddmmyyyy) {
    day = parseInt(ddmmyyyy[1], 10);
    month = parseInt(ddmmyyyy[2], 10);
    year = parseInt(ddmmyyyy[3], 10);
  } else if (yyyymmdd) {
    year = parseInt(yyyymmdd[1], 10);
    month = parseInt(yyyymmdd[2], 10);
    day = parseInt(yyyymmdd[3], 10);
  } else {
    return null;
  }

  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function formatDateDDMMYYYY(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function toLocalDateKey(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function CalendarDatePickerModal({
  visible,
  mode,
  startDate,
  endDate,
  isDarkMode = true,
  onCancel,
  onSelectDate,
}: CalendarDatePickerModalProps) {
  const { height: windowHeight } = useWindowDimensions();

  const today = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, [visible]);

  const parsedStart = useMemo(() => parseLocalDateString(startDate), [startDate]);
  const parsedEnd = useMemo(() => parseLocalDateString(endDate), [endDate]);

  const [draftDate, setDraftDate] = useState<Date | null>(null);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const initial = mode === 'start' ? parsedStart : parsedEnd ?? parsedStart;
    const anchor = initial ?? today;
    setDraftDate(mode === 'start' ? parsedStart : parsedEnd);
    setViewYear(anchor.getFullYear());
    setViewMonth(anchor.getMonth());
    setShowMonthYearPicker(false);
  }, [visible, mode, parsedStart, parsedEnd, today]);

  const minDate = mode === 'end' ? parsedStart : null;
  const minKey = minDate ? toLocalDateKey(minDate) : null;
  const todayKey = toLocalDateKey(today);

  // Range endpoints for highlighting
  const effectiveStart = mode === 'start' ? draftDate : parsedStart;
  const effectiveEnd = mode === 'end' ? draftDate : parsedEnd;
  const rangeStartKey =
    effectiveStart && effectiveEnd && toLocalDateKey(effectiveStart) <= toLocalDateKey(effectiveEnd)
      ? toLocalDateKey(effectiveStart)
      : null;
  const rangeEndKey =
    effectiveStart && effectiveEnd && toLocalDateKey(effectiveStart) <= toLocalDateKey(effectiveEnd)
      ? toLocalDateKey(effectiveEnd)
      : null;

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // Convert JS getDay() (Sun=0..Sat=6) to Monday-first offset (Mon=0..Sun=6)
    const startOffset = (firstOfMonth.getDay() + 6) % 7;

    const cells: Array<Date | null> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push(new Date(viewYear, viewMonth, day));
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    return cells;
  }, [viewYear, viewMonth]);

  const goToPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (date: Date) => {
    if (minKey !== null && toLocalDateKey(date) < minKey) return;
    setDraftDate(date);
    try {
      Haptics.selectionAsync?.();
    } catch {
      // Ignore if haptics unavailable
    }
  };

  const handleQuickPreset = (daysToAdd: number) => {
    const base = mode === 'end' ? parsedStart ?? today : today;
    const target = addLocalDays(base, daysToAdd);
    setDraftDate(target);
    setViewYear(target.getFullYear());
    setViewMonth(target.getMonth());
    setShowMonthYearPicker(false);
    try {
      Haptics.selectionAsync?.();
    } catch {
      // Ignore if haptics unavailable
    }
  };

  const handleDone = () => {
    try {
      Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Ignore if haptics unavailable
    }
    onSelectDate(draftDate ? formatDateDDMMYYYY(draftDate) : '');
  };

  const handleClear = () => {
    onSelectDate('');
  };

  const palette = {
    surface: isDarkMode ? '#151B2E' : '#FFFFFF',
    well: isDarkMode ? '#0B1021' : '#f4f6f9',
    textPrimary: isDarkMode ? '#FFFFFF' : '#1e293b',
    textSecondary: isDarkMode ? '#8E95A9' : '#64748b',
    border: isDarkMode ? '#222A41' : '#cbd5e1',
    accent: '#1951fc',
    rangeBg: isDarkMode ? 'rgba(25, 81, 252, 0.2)' : 'rgba(25, 81, 252, 0.12)',
  };

  const draftKey = draftDate ? toLocalDateKey(draftDate) : null;
  const anchorOtherKey =
    mode === 'end' && parsedStart
      ? toLocalDateKey(parsedStart)
      : mode === 'start' && parsedEnd
        ? toLocalDateKey(parsedEnd)
        : null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.overlay} onPress={onCancel}>
        <Pressable
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              maxHeight: windowHeight * 0.9,
            },
          ]}
          onPress={() => {}}
        >
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            {/* Header */}
            <View style={styles.headerRow}>
              <View>
                <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>SET A GOAL</Text>
                <Text style={[styles.title, { color: palette.textPrimary }]}>
                  {mode === 'start' ? 'Start date' : 'End date'}
                </Text>
              </View>
              <View style={[styles.selectedPill, { backgroundColor: palette.well, borderColor: palette.border }]}>
                <Text
                  style={[
                    styles.selectedPillText,
                    { color: draftDate ? palette.textPrimary : palette.textSecondary },
                  ]}
                >
                  {draftDate ? formatDateDDMMYYYY(draftDate) : 'dd/mm/yyyy'}
                </Text>
              </View>
            </View>

            {/* Month / Year Navigation */}
            <View style={styles.monthNavRow}>
              <TouchableOpacity
                style={[styles.navBtn, { backgroundColor: palette.well, borderColor: palette.border }]}
                onPress={goToPrevMonth}
                activeOpacity={0.75}
              >
                <Ionicons name="chevron-back" size={18} color={palette.textPrimary} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.monthYearTrigger}
                onPress={() => setShowMonthYearPicker((prev) => !prev)}
                activeOpacity={0.75}
              >
                <Text style={[styles.monthYearText, { color: palette.textPrimary }]}>
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </Text>
                <Ionicons
                  name={showMonthYearPicker ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={palette.textSecondary}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.navBtn, { backgroundColor: palette.well, borderColor: palette.border }]}
                onPress={goToNextMonth}
                activeOpacity={0.75}
              >
                <Ionicons name="chevron-forward" size={18} color={palette.textPrimary} />
              </TouchableOpacity>
            </View>

            {showMonthYearPicker ? (
              <View style={[styles.quickJumpBox, { backgroundColor: palette.well, borderColor: palette.border }]}>
                <View style={styles.yearStepperRow}>
                  <TouchableOpacity
                    style={styles.yearStepBtn}
                    onPress={() => setViewYear((y) => y - 1)}
                  >
                    <Ionicons name="chevron-back" size={16} color={palette.textPrimary} />
                  </TouchableOpacity>
                  <Text style={[styles.yearLabel, { color: palette.textPrimary }]}>{viewYear}</Text>
                  <TouchableOpacity
                    style={styles.yearStepBtn}
                    onPress={() => setViewYear((y) => y + 1)}
                  >
                    <Ionicons name="chevron-forward" size={16} color={palette.textPrimary} />
                  </TouchableOpacity>
                </View>

                <View style={styles.monthsGrid}>
                  {MONTH_SHORT.map((mLabel, idx) => {
                    const active = idx === viewMonth;
                    return (
                      <TouchableOpacity
                        key={mLabel}
                        style={[
                          styles.monthChip,
                          active && { backgroundColor: palette.accent },
                        ]}
                        onPress={() => {
                          setViewMonth(idx);
                          setShowMonthYearPicker(false);
                        }}
                      >
                        <Text
                          style={[
                            styles.monthChipText,
                            { color: active ? '#FFFFFF' : palette.textPrimary },
                          ]}
                        >
                          {mLabel}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ) : (
              <>
                {/* Weekday Header */}
                <View style={styles.weekdaysRow}>
                  {WEEKDAYS.map((day, i) => (
                    <View key={`${day}-${i}`} style={styles.weekdayCell}>
                      <Text style={[styles.weekdayLabel, { color: palette.textSecondary }]}>
                        {day}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Calendar Day Grid */}
                <View style={styles.daysGrid}>
                  {calendarCells.map((cellDate, idx) => {
                    if (!cellDate) {
                      return <View key={`empty-${idx}`} style={styles.dayCell} />;
                    }

                    const key = toLocalDateKey(cellDate);
                    const isDisabled = minKey !== null && key < minKey;
                    const isSelected = draftKey === key;
                    const isOtherAnchor = !isSelected && anchorOtherKey === key;
                    const isToday = todayKey === key;

                    const inRange =
                      rangeStartKey !== null &&
                      rangeEndKey !== null &&
                      key >= rangeStartKey &&
                      key <= rangeEndKey;
                    const isRangeStart = rangeStartKey !== null && key === rangeStartKey;
                    const isRangeEnd = rangeEndKey !== null && key === rangeEndKey;
                    const showRangeBand = inRange && rangeStartKey !== rangeEndKey;

                    return (
                      <View key={key} style={styles.dayCell}>
                        {showRangeBand && (
                          <View
                            pointerEvents="none"
                            style={[
                              styles.rangeBand,
                              { backgroundColor: palette.rangeBg },
                              isRangeStart && styles.rangeBandStart,
                              isRangeEnd && styles.rangeBandEnd,
                            ]}
                          />
                        )}

                        <TouchableOpacity
                          style={[
                            styles.dayButton,
                            isToday && !isSelected && {
                              borderWidth: 1.5,
                              borderColor: palette.accent,
                            },
                            isOtherAnchor && {
                              backgroundColor: palette.rangeBg,
                            },
                            isSelected && {
                              backgroundColor: palette.accent,
                            },
                            isDisabled && { opacity: 0.28 },
                          ]}
                          disabled={isDisabled}
                          onPress={() => handleSelectDay(cellDate)}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.dayText,
                              { color: palette.textPrimary },
                              isToday && !isSelected && { color: palette.accent, fontWeight: '700' },
                              isSelected && { color: '#FFFFFF', fontWeight: '700' },
                            ]}
                          >
                            {cellDate.getDate()}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
              </>
            )}

            {/* Quick-Select Presets */}
            <View style={styles.presetsRow}>
              {mode === 'start' ? (
                <TouchableOpacity
                  style={[styles.presetPill, { backgroundColor: palette.well, borderColor: palette.border }]}
                  onPress={() => handleQuickPreset(0)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.presetText, { color: palette.textPrimary }]}>Today</Text>
                </TouchableOpacity>
              ) : (
                <>
                  {[21, 30, 90].map((days) => (
                    <TouchableOpacity
                      key={days}
                      style={[styles.presetPill, { backgroundColor: palette.well, borderColor: palette.border }]}
                      onPress={() => handleQuickPreset(days)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.presetText, { color: palette.textPrimary }]}>
                        +{days} days
                      </Text>
                    </TouchableOpacity>
                  ))}
                </>
              )}
            </View>

            {/* Footer Actions */}
            <View style={styles.footerRow}>
              <TouchableOpacity
                style={[styles.clearBtn, { borderColor: palette.border }]}
                onPress={handleClear}
                activeOpacity={0.8}
              >
                <Text style={[styles.clearText, { color: palette.textSecondary }]}>Clear</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.cancelBtn, { backgroundColor: palette.well, borderColor: palette.border }]}
                onPress={onCancel}
                activeOpacity={0.8}
              >
                <Text style={[styles.cancelText, { color: palette.textPrimary }]}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.doneBtn, { backgroundColor: palette.accent }]}
                onPress={handleDone}
                activeOpacity={0.85}
              >
                <Text style={styles.doneText}>Done</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  eyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  selectedPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  selectedPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  monthNavRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  navBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthYearTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  monthYearText: {
    fontSize: 15,
    fontWeight: '700',
  },
  quickJumpBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  yearStepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  yearStepBtn: {
    padding: 6,
  },
  yearLabel: {
    fontSize: 16,
    fontWeight: '700',
  },
  monthsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  monthChip: {
    width: '23%',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  monthChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  weekdaysRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  weekdayCell: {
    width: '14.2857%',
    alignItems: 'center',
    paddingVertical: 4,
  },
  weekdayLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  dayCell: {
    width: '14.2857%',
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  rangeBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 4,
    bottom: 4,
  },
  rangeBandStart: {
    left: '50%',
  },
  rangeBandEnd: {
    right: '50%',
  },
  dayButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dayText: {
    fontSize: 14,
    fontWeight: '500',
  },
  presetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  presetPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8,
  },
  clearBtn: {
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  clearText: {
    fontSize: 14,
    fontWeight: '600',
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
  },
  doneBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  doneText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
