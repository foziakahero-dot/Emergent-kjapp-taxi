import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './Typography';
import { V10Action, v10 } from './V10UI';
import { colors, font, useColorTheme } from '@/src/theme';

export function DriverNavigationPanel({ navigation: n, onExternal }: { navigation: {
  loading: boolean; instruction: string; error: string; muted: boolean;
  distanceRemaining?: number; durationRemaining?: number;
  stop(): Promise<void>; toggleMuted(): Promise<void>;
}; onExternal(): void }) {
  useColorTheme();
  const insets = useSafeAreaInsets();
  const remaining = [
    n.distanceRemaining == null ? '' : n.distanceRemaining < 1000 ? `${Math.round(n.distanceRemaining)} m` : `${(n.distanceRemaining / 1000).toFixed(1).replace('.', ',')} km`,
    n.durationRemaining == null ? '' : `${Math.ceil(n.durationRemaining / 60)} min`,
  ].filter(Boolean).join('  ·  ');
  return <View testID="driver-native-navigation" style={{ position: 'absolute', top: insets.top + 8,
    left: 12, right: 12, borderRadius: 24, padding: 16, gap: 10, backgroundColor: colors.surface, borderWidth:1, borderColor:colors.lineStrong, boxShadow:colors.elevation2 }}>
    <Text accessibilityRole="header" style={[v10.heading,{fontFamily:font.bold, fontSize:24, lineHeight:30}]}>{n.loading ? 'Beregner kjørerute…' : n.instruction || 'Følg ruten til avtalt stopp'}</Text>
    {!!remaining && <Text style={[v10.body,{fontFamily:font.semibold, fontVariant:['tabular-nums'], color:colors.textSecondary}]}>{remaining}</Text>}
    {n.error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{n.error}</Text> : null}
    <View style={{ flexDirection: 'row', flexWrap:'wrap', gap: 8 }}>
      <V10Action small kind="soft" label={n.muted ? 'Slå på tale' : 'Demp tale'} onPress={() => void n.toggleMuted().catch(() => {})} />
      <V10Action small kind="soft" label="Tilbake til tur" onPress={() => void n.stop()} />
    </View>
    <V10Action small kind="ghost" label="Google Maps / Waze" onPress={onExternal} />
  </View>;
}
