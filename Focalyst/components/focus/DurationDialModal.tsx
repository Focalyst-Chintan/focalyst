import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type DurationDialModalProps = {
  visible: boolean;
  title: string;
  value: number;
  min: number;
  max: number;
  unitSingular: string;
  unitPlural: string;
  isDarkMode: boolean;
  onSelect: (value: number) => void;
  onClose: () => void;
};

const TICK_SPACING = 15;
const HAPTIC_THROTTLE_MS = 85;
const DRAG_SNAP_DELAY_MS = 80;

type DialReadoutHandle = {
  setDisplayValue: (val: number) => void;
};

const DialReadout = React.forwardRef<
  DialReadoutHandle,
  { initialValue: number; unitSingular: string; unitPlural: string; isDarkMode: boolean }
>(function DialReadout({ initialValue, unitSingular, unitPlural, isDarkMode }, ref) {
  const [val, setVal] = useState(initialValue);

  useImperativeHandle(
    ref,
    () => ({
      setDisplayValue: (next: number) => {
        setVal((prev) => (prev === next ? prev : next));
      },
    }),
    []
  );

  const unit = val === 1 ? unitSingular : unitPlural;

  return (
    <View style={styles.readoutRow}>
      <Text style={[styles.readoutNumber, { color: isDarkMode ? '#FFFFFF' : '#0A1530' }]}>{val}</Text>
      <Text style={[styles.readoutUnit, { color: isDarkMode ? '#93C5FD' : '#1951fc' }]}>{unit}</Text>
    </View>
  );
});

type TickTrackProps = {
  min: number;
  max: number;
  sidePadding: number;
  isDarkMode: boolean;
};

const TickTrack = React.memo(function TickTrack({ min, max, sidePadding, isDarkMode }: TickTrackProps) {
  const ticks = useMemo(() => {
    const items: number[] = [];
    for (let i = min; i <= max; i++) items.push(i);
    return items;
  }, [min, max]);

  const majorColor = isDarkMode ? 'rgba(255, 255, 255, 0.48)' : 'rgba(15, 23, 42, 0.38)';
  const minorColor = isDarkMode ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.14)';
  const labelColor = isDarkMode ? '#64748B' : '#94A3B8';

  return (
    <View style={[styles.trackRow, { paddingHorizontal: sidePadding }]}>
      {ticks.map((item) => {
        const isMajor = item % 5 === 0 || item === min;
        return (
          <View key={item} style={styles.tickSlot}>
            <View
              style={[
                styles.tickLine,
                isMajor ? styles.tickMajor : styles.tickMinor,
                { backgroundColor: isMajor ? majorColor : minorColor },
              ]}
            />
            {isMajor ? (
              <Text numberOfLines={1} style={[styles.tickLabel, { color: labelColor }]}>
                {item}
              </Text>
            ) : (
              <View style={styles.tickLabelSpacer} />
            )}
          </View>
        );
      })}
    </View>
  );
});

export function DurationDialModal({
  visible,
  title,
  value,
  min,
  max,
  unitSingular,
  unitPlural,
  isDarkMode,
  onSelect,
  onClose,
}: DurationDialModalProps) {
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const readoutRef = useRef<DialReadoutHandle>(null);

  const clampedInitial = Math.max(min, Math.min(max, Math.round(value || min)));
  const liveValueRef = useRef<number>(clampedInitial);
  const lastOffsetRef = useRef<number>((clampedInitial - min) * TICK_SPACING);
  const lastHapticAtRef = useRef<number>(0);
  const isMomentumScrollingRef = useRef<boolean>(false);
  const snapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const rulerWidth = Math.min(screenWidth, 540);
  const sidePadding = Math.max(0, Math.floor((rulerWidth - TICK_SPACING) / 2));

  const clearSnapTimeout = useCallback(() => {
    if (snapTimeoutRef.current !== null) {
      clearTimeout(snapTimeoutRef.current);
      snapTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      clearSnapTimeout();
      isMomentumScrollingRef.current = false;
      return;
    }
    const initial = Math.max(min, Math.min(max, Math.round(value || min)));
    const initialOffset = (initial - min) * TICK_SPACING;
    liveValueRef.current = initial;
    lastOffsetRef.current = initialOffset;
    isMomentumScrollingRef.current = false;
    readoutRef.current?.setDisplayValue(initial);
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({
        x: initialOffset,
        animated: false,
      });
    }, 24);
    return () => {
      clearTimeout(timer);
      clearSnapTimeout();
    };
  }, [visible, value, min, max, clearSnapTimeout]);

  const updateFromOffset = useCallback(
    (offsetX: number, withHaptic: boolean) => {
      lastOffsetRef.current = offsetX;
      const idx = Math.max(0, Math.min(max - min, Math.round(offsetX / TICK_SPACING)));
      const nextVal = min + idx;
      if (nextVal !== liveValueRef.current) {
        liveValueRef.current = nextVal;
        readoutRef.current?.setDisplayValue(nextVal);
        if (withHaptic && !isMomentumScrollingRef.current) {
          const now = Date.now();
          if (now - lastHapticAtRef.current >= HAPTIC_THROTTLE_MS) {
            lastHapticAtRef.current = now;
            try {
              void Haptics.selectionAsync();
            } catch {}
          }
        }
      }
      return idx;
    },
    [min, max]
  );

  const snapToNearest = useCallback(
    (offsetX: number) => {
      const idx = updateFromOffset(offsetX, false);
      const targetX = idx * TICK_SPACING;
      if (Math.abs(offsetX - targetX) > 0.5) {
        scrollRef.current?.scrollTo({ x: targetX, animated: true });
      }
    },
    [updateFromOffset]
  );

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      updateFromOffset(e.nativeEvent.contentOffset.x, true);
    },
    [updateFromOffset]
  );

  const handleScrollBeginDrag = useCallback(() => {
    clearSnapTimeout();
    isMomentumScrollingRef.current = false;
  }, [clearSnapTimeout]);

  const handleScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetX = e.nativeEvent.contentOffset.x;
      lastOffsetRef.current = offsetX;
      clearSnapTimeout();
      snapTimeoutRef.current = setTimeout(() => {
        snapTimeoutRef.current = null;
        if (!isMomentumScrollingRef.current) {
          snapToNearest(lastOffsetRef.current);
        }
      }, DRAG_SNAP_DELAY_MS);
    },
    [clearSnapTimeout, snapToNearest]
  );

  const handleMomentumScrollBegin = useCallback(() => {
    clearSnapTimeout();
    isMomentumScrollingRef.current = true;
  }, [clearSnapTimeout]);

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearSnapTimeout();
      isMomentumScrollingRef.current = false;
      snapToNearest(e.nativeEvent.contentOffset.x);
    },
    [clearSnapTimeout, snapToNearest]
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.modalContainer}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close dial picker" />
        <View
          style={[
            styles.sheet,
            {
              width: rulerWidth,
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
            <Text style={[styles.title, { color: isDarkMode ? '#FFFFFF' : '#0A1530' }]}>{title}</Text>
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

          <DialReadout
            ref={readoutRef}
            initialValue={clampedInitial}
            unitSingular={unitSingular}
            unitPlural={unitPlural}
            isDarkMode={isDarkMode}
          />

          <View style={styles.rulerContainer}>
            <View pointerEvents="none" style={styles.centerIndicatorWrap}>
              <View style={styles.centerIndicatorDot} />
              <View style={styles.centerIndicatorLine} />
            </View>
            <ScrollView
              ref={scrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              contentInsetAdjustmentBehavior="never"
              directionalLockEnabled={true}
              decelerationRate={0.992}
              scrollEventThrottle={16}
              onScroll={handleScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              onMomentumScrollBegin={handleMomentumScrollBegin}
              onMomentumScrollEnd={handleMomentumScrollEnd}
            >
              <TickTrack min={min} max={max} sidePadding={sidePadding} isDarkMode={isDarkMode} />
            </ScrollView>
          </View>

          <Pressable
            onPress={() => {
              onSelect(liveValueRef.current);
              onClose();
            }}
            accessibilityRole="button"
            accessibilityLabel="Select value"
            style={({ pressed }) => [styles.selectBtn, { opacity: pressed ? 0.88 : 1 }]}
          >
            <Text style={styles.selectBtnText}>Select</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(4, 6, 12, 0.68)',
  },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: 10,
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
    paddingHorizontal: 22,
    paddingVertical: 6,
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
  readoutRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    marginBottom: 18,
  },
  readoutNumber: {
    fontSize: 48,
    lineHeight: 54,
    fontWeight: '700',
    letterSpacing: -1.2,
    fontVariant: ['tabular-nums'],
  },
  readoutUnit: {
    fontSize: 18,
    fontWeight: '600',
  },
  rulerContainer: {
    height: 84,
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 24,
  },
  centerIndicatorWrap: {
    position: 'absolute',
    top: 2,
    left: '50%',
    marginLeft: -4,
    width: 8,
    alignItems: 'center',
    zIndex: 10,
  },
  centerIndicatorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#3781fc',
    marginBottom: 2,
  },
  centerIndicatorLine: {
    width: 2.5,
    height: 52,
    borderRadius: 2,
    backgroundColor: '#3781fc',
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 76,
  },
  tickSlot: {
    width: TICK_SPACING,
    height: 76,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  tickLine: {
    width: 2,
    borderRadius: 1,
    marginBottom: 8,
  },
  tickMajor: {
    height: 34,
  },
  tickMinor: {
    height: 18,
  },
  tickLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    width: 32,
    textAlign: 'center',
  },
  tickLabelSpacer: {
    height: 14,
  },
  selectBtn: {
    marginHorizontal: 22,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#1951fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
