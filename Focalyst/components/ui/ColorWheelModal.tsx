import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import * as Haptics from 'expo-haptics';

interface ColorWheelModalProps {
  visible: boolean;
  initialColor: string;
  isDarkMode?: boolean;
  previewIcon?: string;
  onCancel: () => void;
  onApply: (hexColor: string) => void;
}

const WEDGE_COUNT = 72;
const DEFAULT_HEX = '#3B82F6';

function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }
  return null;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const normalized = normalizeHex(hex) ?? DEFAULT_HEX;
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2);
    } else {
      h = 60 * ((r - g) / delta + 4);
    }
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  const v = max;
  return { h, s, v };
}

function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function buildWedgePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const startRad = (startDeg * Math.PI) / 180;
  const endRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

export function ColorWheelModal({
  visible,
  initialColor,
  isDarkMode = true,
  previewIcon,
  onCancel,
  onApply,
}: ColorWheelModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const wheelSize = useMemo(() => {
    const byWidth = windowWidth - 104;
    const byHeight = Math.floor(windowHeight * 0.28);
    return Math.max(168, Math.min(232, byWidth, byHeight));
  }, [windowWidth, windowHeight]);

  const radius = wheelSize / 2;
  const sliderWidth = Math.min(264, Math.max(200, wheelSize + 16));

  const [hsv, setHsv] = useState(() => hexToHsv(initialColor));
  const [hexInput, setHexInput] = useState(() => normalizeHex(initialColor) ?? DEFAULT_HEX);
  const [isEditingHex, setIsEditingHex] = useState(false);

  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;

  const wheelRef = useRef<View>(null);
  const wheelOriginRef = useRef<{ x: number; y: number } | null>(null);

  const sliderRef = useRef<View>(null);
  const sliderOriginRef = useRef<{ x: number; width: number } | null>(null);

  useEffect(() => {
    if (visible) {
      const nextHsv = hexToHsv(initialColor);
      setHsv(nextHsv);
      setHexInput(hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v));
      setIsEditingHex(false);
    }
  }, [visible, initialColor]);

  const currentHex = useMemo(() => hsvToHex(hsv.h, hsv.s, hsv.v), [hsv.h, hsv.s, hsv.v]);
  const fullBrightnessHex = useMemo(() => hsvToHex(hsv.h, hsv.s, 1), [hsv.h, hsv.s]);

  const wedges = useMemo(() => {
    const step = 360 / WEDGE_COUNT;
    return Array.from({ length: WEDGE_COUNT }, (_, i) => {
      const angle = i * step;
      return {
        key: i,
        d: buildWedgePath(radius, radius, radius, angle, angle + step + 0.6),
        fill: hsvToHex(angle, 1, 1),
      };
    });
  }, [radius]);

  const updateWheelFromPoint = (localX: number, localY: number) => {
    const dx = localX - radius;
    const dy = localY - radius;
    const dist = Math.min(Math.hypot(dx, dy), radius);
    const s = radius > 0 ? dist / radius : 0;
    let h = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (h < 0) h += 360;

    const next = { h, s, v: hsvRef.current.v };
    setHsv(next);
    setHexInput(hsvToHex(next.h, next.s, next.v));
  };

  const updateSliderFromX = (localX: number, width: number) => {
    const clamped = Math.max(0, Math.min(width, localX));
    const v = width > 0 ? clamped / width : 1;
    const next = { h: hsvRef.current.h, s: hsvRef.current.s, v };
    setHsv(next);
    setHexInput(hsvToHex(next.h, next.s, next.v));
  };

  const wheelPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY, pageX, pageY } = evt.nativeEvent;
          updateWheelFromPoint(locationX, locationY);
          wheelRef.current?.measureInWindow((wx, wy) => {
            wheelOriginRef.current = { x: wx, y: wy };
            updateWheelFromPoint(pageX - wx, pageY - wy);
          });
        },
        onPanResponderMove: (evt) => {
          const { pageX, pageY, locationX, locationY } = evt.nativeEvent;
          if (wheelOriginRef.current) {
            updateWheelFromPoint(
              pageX - wheelOriginRef.current.x,
              pageY - wheelOriginRef.current.y
            );
          } else {
            updateWheelFromPoint(locationX, locationY);
          }
        },
      }),
    [radius]
  );

  const sliderPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          const { locationX, pageX } = evt.nativeEvent;
          updateSliderFromX(locationX, sliderWidth);
          sliderRef.current?.measureInWindow((sx, _sy, sw) => {
            const width = sw || sliderWidth;
            sliderOriginRef.current = { x: sx, width };
            updateSliderFromX(pageX - sx, width);
          });
        },
        onPanResponderMove: (evt) => {
          const { pageX, locationX } = evt.nativeEvent;
          if (sliderOriginRef.current) {
            updateSliderFromX(
              pageX - sliderOriginRef.current.x,
              sliderOriginRef.current.width
            );
          } else {
            updateSliderFromX(locationX, sliderWidth);
          }
        },
      }),
    [sliderWidth]
  );

  const handleHexChange = (text: string) => {
    const formatted = text.startsWith('#') ? text.toUpperCase() : `#${text.toUpperCase()}`;
    setHexInput(formatted);
    if (/^#[0-9A-F]{6}$/.test(formatted)) {
      setHsv(hexToHsv(formatted));
    }
  };

  const handleHexBlur = () => {
    setIsEditingHex(false);
    const normalized = normalizeHex(hexInput);
    if (normalized) {
      setHsv(hexToHsv(normalized));
      setHexInput(normalized);
    } else {
      setHexInput(currentHex);
    }
  };

  const handleApplyPress = () => {
    const finalHex = normalizeHex(hexInput) ?? currentHex;
    try {
      Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Ignore when haptics are unavailable
    }
    onApply(finalHex);
  };

  const thumbAngleRad = (hsv.h * Math.PI) / 180;
  const thumbX = radius + hsv.s * radius * Math.cos(thumbAngleRad);
  const thumbY = radius + hsv.s * radius * Math.sin(thumbAngleRad);
  const sliderThumbX = hsv.v * sliderWidth;

  const palette = {
    surface: isDarkMode ? '#151B2E' : '#FFFFFF',
    well: isDarkMode ? '#0B1021' : '#f4f6f9',
    textPrimary: isDarkMode ? '#FFFFFF' : '#1e293b',
    textSecondary: isDarkMode ? '#8E95A9' : '#64748b',
    border: isDarkMode ? '#222A41' : '#cbd5e1',
    accent: '#1951fc',
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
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
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}
          >
            {/* Header: Live Preview Swatch + Editable Hex Input */}
            <View style={styles.previewRow}>
              <View
                style={[
                  styles.previewBadge,
                  {
                    backgroundColor: currentHex,
                    borderColor: isDarkMode ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)',
                  },
                ]}
              >
                {previewIcon ? (
                  <Text style={styles.previewIconText}>{previewIcon}</Text>
                ) : null}
              </View>

              <View style={styles.previewMeta}>
                <Text style={[styles.title, { color: palette.textPrimary }]}>Custom Color</Text>
                <View
                  style={[
                    styles.hexInputWrapper,
                    { backgroundColor: palette.well, borderColor: palette.border },
                  ]}
                >
                  <TextInput
                    style={[styles.hexInput, { color: palette.textPrimary }]}
                    value={isEditingHex ? hexInput : currentHex}
                    onFocus={() => {
                      setIsEditingHex(true);
                      setHexInput(currentHex);
                    }}
                    onChangeText={handleHexChange}
                    onBlur={handleHexBlur}
                    placeholder="#3B82F6"
                    placeholderTextColor={palette.textSecondary}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={7}
                    returnKeyType="done"
                    onSubmitEditing={handleHexBlur}
                  />
                </View>
              </View>
            </View>

            {/* Circular HSV Color Wheel */}
            <View
              ref={wheelRef}
              style={[styles.wheelContainer, { width: wheelSize, height: wheelSize }]}
              {...wheelPanResponder.panHandlers}
            >
              <Svg width={wheelSize} height={wheelSize}>
                <Defs>
                  <RadialGradient id="saturationGrad" cx="50%" cy="50%" r="50%">
                    <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
                    <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                  </RadialGradient>
                </Defs>

                {wedges.map((w) => (
                  <Path key={w.key} d={w.d} fill={w.fill} />
                ))}

                <Circle cx={radius} cy={radius} r={radius} fill="url(#saturationGrad)" />
                <Circle
                  cx={radius}
                  cy={radius}
                  r={radius}
                  fill="#000000"
                  fillOpacity={1 - hsv.v}
                />
                <Circle
                  cx={radius}
                  cy={radius}
                  r={radius - 1}
                  fill="none"
                  stroke={palette.border}
                  strokeWidth={2}
                />
              </Svg>

              {/* Draggable Wheel Thumb */}
              <View
                pointerEvents="none"
                style={[
                  styles.wheelThumb,
                  {
                    backgroundColor: currentHex,
                    left: thumbX - 13,
                    top: thumbY - 13,
                  },
                ]}
              />
            </View>

            {/* Brightness Slider */}
            <View style={styles.sliderSection}>
              <View style={styles.sliderLabelRow}>
                <Text style={[styles.sliderLabel, { color: palette.textSecondary }]}>
                  BRIGHTNESS
                </Text>
                <Text style={[styles.sliderValue, { color: palette.textSecondary }]}>
                  {Math.round(hsv.v * 100)}%
                </Text>
              </View>

              <View
                ref={sliderRef}
                style={[styles.sliderTouchArea, { width: sliderWidth }]}
                {...sliderPanResponder.panHandlers}
              >
                <View style={[styles.sliderTrackWrap, { borderColor: palette.border }]}>
                  <Svg width={sliderWidth} height={14}>
                    <Defs>
                      <LinearGradient id="brightnessGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                        <Stop offset="0%" stopColor="#000000" />
                        <Stop offset="100%" stopColor={fullBrightnessHex} />
                      </LinearGradient>
                    </Defs>
                    <Rect
                      x={0}
                      y={0}
                      width={sliderWidth}
                      height={14}
                      rx={7}
                      ry={7}
                      fill="url(#brightnessGrad)"
                    />
                  </Svg>
                </View>

                <View
                  pointerEvents="none"
                  style={[
                    styles.sliderThumb,
                    {
                      backgroundColor: currentHex,
                      left: Math.max(0, Math.min(sliderWidth, sliderThumbX)) - 11,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Footer Actions */}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[styles.cancelBtn, { borderColor: palette.border, backgroundColor: palette.well }]}
                onPress={onCancel}
                activeOpacity={0.8}
              >
                <Text style={[styles.cancelText, { color: palette.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.applyBtn, { backgroundColor: palette.accent }]}
                onPress={handleApplyPress}
                activeOpacity={0.85}
              >
                <Text style={styles.applyText}>Apply</Text>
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
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 12,
  },
  scrollContent: {
    alignItems: 'center',
    gap: 18,
  },
  previewRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  previewBadge: {
    width: 52,
    height: 52,
    borderRadius: 16,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  previewIconText: {
    fontSize: 24,
  },
  previewMeta: {
    flex: 1,
    gap: 6,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  hexInputWrapper: {
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  hexInput: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.8,
    padding: 0,
  },
  wheelContainer: {
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  wheelThumb: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 3,
    elevation: 5,
  },
  sliderSection: {
    width: '100%',
    alignItems: 'center',
    gap: 8,
  },
  sliderLabelRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  sliderLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  sliderValue: {
    fontSize: 11,
    fontWeight: '600',
  },
  sliderTouchArea: {
    height: 28,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderTrackWrap: {
    height: 14,
    borderRadius: 7,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  sliderThumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    top: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 3,
    elevation: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
    marginTop: 2,
  },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
  },
  applyBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
