import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Marker } from 'react-native-maps';
import Ionicons from '@react-native-vector-icons/ionicons';
import { MARKER_Z_INDEX, spotAccessibilityLabel } from '../lib/mapMarkers';
import { colors, createThemedStyles } from '../theme/theme';

// One pickup spot on the Map tab: a round badge with a short pointer at the
// bottom, so the pointer's tip sits on the pickup point.
//   available  blue (primary)  at least one ride here has a seat
//   full       gray            every ride here is full
//   selected   teal (rider)    the spot whose card is open; drawn larger
//                              and above every other marker
// A spot with one ride shows a car; with more, the number of rides.
//
// It is a custom view rather than a native pin because Android's pinColor
// keeps only the hue of a color, so a gray pin would come out saturated.
// The colors come from theme/theme.js, so Dark and High Contrast apply.
//
// Native maps turn a custom marker into a still image. It keeps redrawing
// for MARKER_DRAW_MS after it is drawn (stopping at once can leave it blank
// on Android), then stops, which is much cheaper with many markers. The Map
// screen keys each marker by its look, so a change of state or palette
// draws a fresh one.
export const MARKER_DRAW_MS = 500;

// Badge diameter, normal and selected.
const SIZE = 30;
const SELECTED_SIZE = 38;
// Height of the pointer under the badge.
const POINTER = 7;
const COUNT_TEXT = { fontSize: 13 };
// How far the marker rises above its point (badge + pointer + outline).
export const RIDE_MARKER_HEIGHT = SELECTED_SIZE + POINTER + 4;

export function markerColorFor(state) {
  if (state === 'selected') return colors.rider;
  if (state === 'full') return colors.markerFull;
  return colors.primary;
}

export default function RideSpotMarker({ spot, state, onPress }) {
  const [isDrawing, setIsDrawing] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setIsDrawing(false), MARKER_DRAW_MS);
    return () => clearTimeout(timer);
  }, []);

  const fill = markerColorFor(state);
  const isSelected = state === 'selected';
  const size = isSelected ? SELECTED_SIZE : SIZE;
  const count = spot.rides.length;

  return (
    <Marker
      coordinate={spot.coordinate}
      // The pointer's tip, at the bottom middle of the view, is the point.
      anchor={{ x: 0.5, y: 1 }}
      zIndex={MARKER_Z_INDEX[state]}
      tracksViewChanges={isDrawing}
      onPress={onPress}
      accessibilityLabel={spotAccessibilityLabel(spot)}
    >
      <View style={styles.wrap} testID={`ride-marker-${state}`}>
        <View
          testID="ride-marker-badge"
          style={[
            styles.badge,
            { width: size, height: size, borderRadius: size / 2, backgroundColor: fill },
          ]}
        >
          {count > 1 ? (
            // Fixed size (inline, so the app's text size doesn't scale it):
            // it has to fit inside the badge.
            <Text style={[styles.count, COUNT_TEXT]} allowFontScaling={false}>
              {count > 99 ? '99+' : count}
            </Text>
          ) : (
            <Ionicons name="car" size={isSelected ? 20 : 16} color={colors.textOnAccent} />
          )}
        </View>
        <View style={[styles.pointer, { borderTopColor: fill }]} />
      </View>
    </Marker>
  );
}

const styles = createThemedStyles(() => ({
  // A little padding so the outline and shadow aren't clipped from the
  // marker's image.
  wrap: {
    alignItems: 'center',
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.markerOutline,
  },
  count: {
    fontWeight: '800',
    color: colors.textOnAccent,
  },
  pointer: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: POINTER,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
}));
