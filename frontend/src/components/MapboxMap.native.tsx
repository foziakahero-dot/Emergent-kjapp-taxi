import { mapContentInsets, mapFocusPoints, MapContentInsets, MapFocusMode } from '@/src/lib/mapFocus';
import { CarEtaBadge, carEtaLabel } from './CarEtaBadge';
import { DriverMarkerPopup } from './DriverMarkerPopup';
import { MapCarData, distanceKm } from '@/src/lib/liveCars';
import { MapCar } from '@/src/components/MapMarkers';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleProp, View, ViewStyle } from 'react-native';
import Mapbox, {
  Camera,
  LineLayer,
  MapView,
  MarkerView,
  ShapeSource,
  StyleImport,
} from '@rnmapbox/maps';
import { PointMarker } from './PointMarker';
import { Text } from './Typography';
import { colors, font, useColorTheme } from '@/src/theme';
import { Icon } from './Icon';
import { useSmoothPosition } from './useSmoothPosition';
import { InteractiveMap as RasterInteractiveMap } from './RasterMap';

type LL = { lat: number; lng: number };
type Car = MapCarData;

const OSLO: LL = { lat: 59.9139, lng: 10.7522 };
const TOKEN = (process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN || '').trim();
const STYLE_URL = 'mapbox://styles/mapbox/standard';

if (TOKEN) {
  Mapbox.setAccessToken(TOKEN);
}

type Props = {
  pickup?: LL | null;
  dropoff?: LL | null;
  route?: number[][] | null;
  focusRoute?: number[][] | null;
  cars?: Car[];
  activeCar?: Car | null;
  user?: LL | null;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  interactive?: boolean;
  showControls?: boolean;
  focusMode?: MapFocusMode;
  focusRevision?: number;
  contentInsets?: Partial<MapContentInsets>;
};

function MarkerCar({ car, selected = false, onPress }: { car: Car; selected?: boolean; onPress?: () => void }) {
  useColorTheme();
  const smooth = useSmoothPosition(car, 250);
  if (!smooth) return null;
  // The geographical point is the car centre, below the 22 dp ETA badge.
  return <MarkerView coordinate={[smooth.lng, smooth.lat]} anchor={{ x: .5, y: (22 + 50 / 2) / 74 }} allowOverlap>
    <Pressable collapsable={false} testID={`driver-marker-${car.id}`} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={`${car.name || 'Sjåfør'}, ${car.car || 'bil'}, ${carEtaLabel(car)}`} onPress={onPress} style={{ width: 130, height: 74, alignItems: 'center' }}>
      <CarEtaBadge car={car} /><MapCar heading={smooth.heading} selected={selected} vehicleType={car.type} bodyType={car.body_type} />
    </Pressable>
  </MarkerView>;
}

export function MapboxInteractiveMap({
  pickup,
  dropoff,
  route,
  focusRoute,
  cars = [],
  activeCar,
  user,
  style,
  testID,
  interactive = true,
  showControls = true,
  focusMode = 'route',
  focusRevision = 0,
  contentInsets,
}: Props) {
  const mapAppearance = useColorTheme();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = cars.find(car => car.id === selectedId);
  useEffect(() => { if (selectedId && !selected) setSelectedId(null); }, [selectedId, selected]);
  const lastAutoFrame = useRef('');
  const withDistance = (car: Car): Car => ({ ...car, distance_km: pickup || user ? distanceKm((pickup || user)!, car) : undefined });
  const cameraRef = useRef<any>(null);
  const mapRef = useRef<any>(null);
  const [manual, setManual] = useState(false);
  useEffect(() => { setManual(false); }, [focusRevision]);
  const [mapError, setMapError] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const smoothCar = useSmoothPosition(activeCar, 900);

  const focus = useMemo(() => mapFocusPoints({ user, pickup, dropoff, activeCar, cars, focusMode, focusRoute }),
    [user?.lat, user?.lng, pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng, activeCar?.lat, activeCar?.lng, cars, focusMode, focusRoute]);

  const focusKey = focus.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  const padding = mapContentInsets(size.width, size.height, contentInsets);
  const paddingKey = `${padding.top},${padding.right},${padding.bottom},${padding.left}`;
  const cameraPadding = { paddingTop: padding.top, paddingRight: padding.right, paddingBottom: padding.bottom, paddingLeft: padding.left };

  const fitFocus = useCallback((duration = 450) => {
    const camera = cameraRef.current;
    if (!camera || !size.width || !size.height) return;
    if (!focus.length) {
      camera.setCamera?.({
        centerCoordinate: [OSLO.lng, OSLO.lat],
        zoomLevel: activeCar ? 16.5 : 15.8,
        padding: cameraPadding,
        pitch: activeCar ? 40 : 35,
        animationDuration: duration,
        animationMode: 'easeTo',
      });
      return;
    }
    if (focus.length === 1) {
      camera.setCamera?.({
        centerCoordinate: [focus[0].lng, focus[0].lat],
        zoomLevel: activeCar ? 16.5 : 15.8,
        padding: cameraPadding,
        pitch: activeCar ? 40 : 35,
        animationDuration: duration,
        animationMode: 'easeTo',
      });
      return;
    }
    const lngs = focus.map((p) => p.lng);
    const lats = focus.map((p) => p.lat);
    const ne: [number, number] = [Math.max(...lngs), Math.max(...lats)];
    const sw: [number, number] = [Math.min(...lngs), Math.min(...lats)];
    camera.fitBounds?.(ne, sw, [padding.top, padding.right, padding.bottom, padding.left], duration);
  }, [focusKey, paddingKey, size.width, size.height, Boolean(activeCar)]);

  useEffect(() => {
    if (!mapReady || manual) return;
    const nearby = !activeCar && (focusMode === 'nearby' || !dropoff);
    const origin = pickup || user;
    const frame = nearby
      ? `${focusRevision}|${paddingKey}|${size.width},${size.height}|${origin?.lat.toFixed(3)},${origin?.lng.toFixed(3)}|${cars.map(car => car.id).sort().join(',')}`
      : `${focusRevision}|${paddingKey}|${focusKey}`;
    if (lastAutoFrame.current === frame) return;
    lastAutoFrame.current = frame;
    fitFocus(350);
  }, [mapReady, manual, fitFocus, focusRevision]);

  const routeShape = useMemo(() => {
    const coordinates = route?.filter(p => p.length >= 2 && p.every(Number.isFinite)) || [];
    if (coordinates.length < 2) return null;
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates },
    } as any;
  }, [route, pickup?.lat, pickup?.lng, dropoff?.lat, dropoff?.lng]);

  if (!TOKEN || mapError) {
    return (
      <View style={[{ overflow: 'hidden' }, style]}>
      <RasterInteractiveMap
        pickup={pickup}
        dropoff={dropoff}
        route={route}
        focusRoute={focusRoute}
        cars={cars}
        activeCar={activeCar}
        user={user}
        style={{ flex: 1 }}
        testID={testID}
        interactive={interactive}
        showControls={showControls}
        focusMode={focusMode}
        focusRevision={focusRevision}
        contentInsets={contentInsets}
      />
      <View testID="map-error" style={{ position: 'absolute', left: 16, right: 16, top: 62, backgroundColor: colors.surface, padding: 10, borderRadius: 16 }}>
        <Text accessibilityRole="alert">{TOKEN ? 'Mapbox er midlertidig utilgjengelig. Viser reservekart.' : 'Viser reservekart. Mapbox mangler konfigurasjon.'}</Text>
        {TOKEN ? <Pressable testID="map-retry" onPress={() => { setMapError(false); setMapReady(false); }}><Text>Prøv igjen</Text></Pressable> : null}
      </View>
      </View>
    );
  }

  const zoomBy = async (delta: number) => {
    const current = Number(await mapRef.current?.getZoom?.());
    const next = Math.max(3, Math.min(20, (Number.isFinite(current) ? current : 15) + delta));
    setManual(true);
    cameraRef.current?.zoomTo?.(next, 180);
  };

  const recenter = () => {
    setManual(false);
    fitFocus(350);
  };

  return (
    <View testID={testID} onLayout={e => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })} style={[{ backgroundColor: colors.mapCanvas, overflow: 'hidden' }, style]}>
      <MapView
        ref={mapRef}
        style={{ flex: 1 }}
        styleURL={STYLE_URL}
        projection="mercator"
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        rotateEnabled={interactive}
        pitchEnabled={interactive}
        compassEnabled={false}
        scaleBarEnabled={false}
        attributionEnabled
        logoEnabled
        onDidFinishLoadingMap={() => setMapReady(true)}
        onMapLoadingError={() => setMapError(true)}
        onCameraChanged={(state: any) => {
          if (state?.gestures?.isGestureActive) setManual(true);
        }}
      >
        <Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate: [user?.lng ?? OSLO.lng, user?.lat ?? OSLO.lat],
            zoomLevel: user ? 15.8 : 13.4,
            pitch: user ? 35 : 0,
          }}
          minZoomLevel={3}
          maxZoomLevel={20}
        />

        <StyleImport
          id="basemap"
          existing
          config={{
            lightPreset: mapAppearance.effective === 'dark' ? 'night' : 'day',
            theme: mapAppearance.effective === 'dark' ? 'monochrome' : 'default',
            show3dObjects: true,
            show3dBuildings: true,
            show3dLandmarks: true,
            show3dTrees: false,
            showPlaceLabels: true,
            showPointOfInterestLabels: false,
            showRoadLabels: true,
            showPedestrianRoads: true,
            showHdRoads: true,
          } as any}
        />

        {routeShape ? (
          <ShapeSource id="kjapp-route-source" shape={routeShape}>
            <LineLayer
              id="kjapp-route-glow"
              slot="top"
              style={{
                lineColor: colors.route,
                lineWidth: 15,
                lineBlur: 5,
                lineOpacity: 0.38,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <LineLayer
              id="snar-route-casing"
              slot="top"
              style={{ lineColor: colors.bg, lineWidth: 9, lineOpacity: .92, lineCap: 'round', lineJoin: 'round' }}
            />
            <LineLayer
              id="kjapp-route-line"
              slot="top"
              style={{
                lineColor: colors.route,
                lineWidth: 5,
                lineOpacity: 1,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </ShapeSource>
        ) : null}

        {cars.map((car, index) => (
          <MarkerCar key={car.id || `car-${index}`} car={withDistance(car)} selected={car.id === selectedId} onPress={() => setSelectedId(car.id || null)} />
        ))}

        {pickup ? (
          <MarkerView coordinate={[pickup.lng, pickup.lat]} allowOverlap>
            <PointMarker kind="pickup" />
          </MarkerView>
        ) : null}

        {dropoff ? (
          <MarkerView coordinate={[dropoff.lng, dropoff.lat]} allowOverlap>
            <PointMarker kind="dropoff" />
          </MarkerView>
        ) : null}

        {user && (!pickup || Math.abs(user.lat - pickup.lat) > 1e-6 || Math.abs(user.lng - pickup.lng) > 1e-6) ? (
          <MarkerView coordinate={[user.lng, user.lat]} allowOverlap>
            <PointMarker kind="user" />
          </MarkerView>
        ) : null}
        {smoothCar ? (
          <MarkerView coordinate={[smoothCar.lng, smoothCar.lat]} allowOverlap anchor={{ x: .5, y: activeCar?.eta_min != null ? 52 / 77 : .5 }}>
            {activeCar?.eta_min != null ? <View style={{ height: 77, minWidth: 50, alignItems: 'center' }}><Text style={{ height: 24, paddingHorizontal: 10, borderRadius: 9, backgroundColor: colors.surfaceInverse, color: colors.onInverse, fontFamily: font.semibold, fontSize: 12.5, lineHeight: 24 }}>{activeCar.eta_min} min</Text><View style={{ position: 'absolute', top: 27 }}><MapCar heading={smoothCar.heading} active vehicleType={activeCar?.type} bodyType={activeCar?.body_type} /></View></View> : <MapCar heading={smoothCar.heading} active vehicleType={activeCar?.type} bodyType={activeCar?.body_type} />}
          </MarkerView>
        ) : null}

      </MapView>
      {selected ? <DriverMarkerPopup car={withDistance(selected)} onClose={() => setSelectedId(null)} style={{ top: padding.top + 8 }} /> : null}

      {!mapReady ? <View testID="map-loading" pointerEvents="none" style={{ position: 'absolute', left: 16, top: 66, backgroundColor: colors.surface, padding: 12, borderRadius: 16 }}><ActivityIndicator color={colors.accent} /></View> : null}
      {interactive && showControls ? (
        <View style={{ position: 'absolute', right: 14, top: 116, gap: 8 }} pointerEvents="box-none">
          <Ctrl name="plus" onPress={() => void zoomBy(1)} testID="map-zoom-in" />
          <Ctrl name="minus" onPress={() => void zoomBy(-1)} testID="map-zoom-out" />
          <Ctrl name="crosshair" onPress={recenter} testID="map-recenter" />
        </View>
      ) : null}
    </View>
  );
}

function Ctrl({ name, onPress, testID }: { name: any; onPress: () => void; testID: string }) {
  useColorTheme();
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      hitSlop={8}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <Icon name={name} size={20} color={colors.text} />
    </Pressable>
  );
}

export const Map = MapboxInteractiveMap;
export const InteractiveMap = MapboxInteractiveMap;
export default MapboxInteractiveMap;


