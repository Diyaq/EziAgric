import { Image, StyleSheet, Text, View } from 'react-native';

interface Props {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

const ZOOM = 15;
const TILE_SIZE = 256;
const TILE_COUNT = 2 ** ZOOM;
/** Latitude limit of the Web Mercator projection used by map tiles. */
const MAX_LATITUDE = 85.0511;
// OpenStreetMap's tile usage policy requires an identifying User-Agent.
const TILE_HEADERS = { 'User-Agent': 'AmanaMobile/0.1 (com.amana.mobile)' };

/** Position of a coordinate on the tile grid, in (fractional) tiles. */
function toTilePosition(latitude: number, longitude: number) {
  const lat = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude));
  const rad = (lat * Math.PI) / 180;
  return {
    x: ((longitude + 180) / 360) * TILE_COUNT,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * TILE_COUNT,
  };
}

/** Static, non-interactive map centred on a coordinate. */
export function LocationMiniMap({ latitude, longitude, accuracy }: Props) {
  const center = toTilePosition(latitude, longitude);
  const coordinates = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;

  // The 3x3 block of tiles around the centre always covers the map's max size.
  const tiles = [-1, 0, 1].flatMap((dy) =>
    [-1, 0, 1].map((dx) => ({ x: Math.floor(center.x) + dx, y: Math.floor(center.y) + dy })),
  );

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Map showing evidence location at ${coordinates}`}
      testID="location-mini-map"
    >
      <View style={styles.map}>
        {tiles
          .filter(({ y }) => y >= 0 && y < TILE_COUNT)
          .map(({ x, y }) => (
            <Image
              key={`${x}-${y}`}
              source={{
                uri: `https://tile.openstreetmap.org/${ZOOM}/${(x + TILE_COUNT) % TILE_COUNT}/${y}.png`,
                headers: TILE_HEADERS,
              }}
              style={[
                styles.tile,
                {
                  marginLeft: (x - center.x) * TILE_SIZE,
                  marginTop: (y - center.y) * TILE_SIZE,
                },
              ]}
            />
          ))}
        <View style={styles.marker} />
        <Text style={styles.attribution}>© OpenStreetMap contributors</Text>
      </View>
      <Text style={styles.coordinates}>
        📍 {coordinates}
        {accuracy != null ? ` (±${Math.round(accuracy)} m)` : ''}
      </Text>
    </View>
  );
}

const MARKER_SIZE = 16;

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 2 * TILE_SIZE, alignSelf: 'center', gap: 6 },
  map: {
    height: 140,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#e0e8e0',
  },
  tile: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: TILE_SIZE,
    height: TILE_SIZE,
  },
  marker: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: MARKER_SIZE,
    height: MARKER_SIZE,
    marginLeft: -MARKER_SIZE / 2,
    marginTop: -MARKER_SIZE / 2,
    borderRadius: MARKER_SIZE / 2,
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: '#DC2626',
  },
  attribution: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    paddingHorizontal: 4,
    fontSize: 9,
    color: '#333',
    backgroundColor: '#ffffffcc',
  },
  coordinates: { fontSize: 11, color: '#555', fontFamily: 'monospace', textAlign: 'center' },
});
