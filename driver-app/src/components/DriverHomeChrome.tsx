import { LinearGradient } from 'expo-linear-gradient';
import { V10Entrance } from './V10Entrance';
import React, { type RefObject } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { BrandBadge } from './BrandBadge';
import { Text } from './Typography';
import { V10Icon } from './V10Icon';
import { Glass } from './snar10/Glass';
import { colors, font, useColorTheme } from '@/src/theme';
import { kr } from '@/src/lib/format';

export const DRIVER_DOCK_HEIGHT = 76;
export const driverDockBottom = (safeBottom: number) => Math.max(14, safeBottom + 8);
const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function DriverOnlineHeader({ summary, ready, busy, onOffline, onEarnings, target }: {
  summary: any; ready: boolean; busy: boolean; onOffline: () => void; onEarnings: () => void;
  target?: RefObject<View | null>;
}) {
  useColorTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale > 1.2;
  const time = valid(summary?.online_minutes) ? Math.floor(summary.online_minutes) : null;
  const metrics = [
    { label: 'Inntekt i dag', value: valid(summary?.income) ? kr(summary.income) : '—', onPress: onEarnings },
    { label: 'Betalte turer', value: valid(summary?.trips) ? String(summary.trips) : '—' },
    { label: 'Online i dag', value: time === null ? '—' : `${Math.floor(time / 60)} t ${time % 60} min` },
  ];
  return <View testID="driver-online-header" style={{ gap: 10 }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <View accessible accessibilityLabel="SNAR Driver" style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'flex-start' : 'center', gap: compact ? 0 : 7, flexShrink: 1, paddingHorizontal:12, paddingVertical:7, backgroundColor:colors.glass, borderRadius:18, borderWidth:1, borderColor:colors.glassLine }}>
        {!compact && <BrandBadge size={26}/>}
        <Text maxFontSizeMultiplier={1.4} style={{ fontFamily: font.extraBold, fontSize: 21, letterSpacing: -.8, color: colors.text }}>SNAR</Text>
        <Text maxFontSizeMultiplier={1.4} style={{ fontFamily: font.medium, fontSize: 11, letterSpacing: 1.6, color: colors.textSecondary }}>DRIVER</Text>
      </View>
      <Pressable testID="driver-go-offline" accessibilityRole="button" accessibilityLabel={ready ? 'Online. Gå offline' : 'Forbindelsen kontrolleres. Gå offline'}
        accessibilityHint="Avslutter mottak av nye turforespørsler" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onOffline}
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth:1, borderColor:colors.glassLine, flexDirection: 'row', alignItems: 'center', gap: 8,
          backgroundColor: colors.glass, opacity: busy || pressed ? .65 : 1 })}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: ready ? colors.success : colors.warning }} />
        <Text maxFontSizeMultiplier={1.4} style={{ fontFamily: font.semibold, fontSize: 15, color: ready ? colors.success : colors.warning }}>{ready ? 'Online' : 'Avventer'}</Text>
        <V10Icon name="power" size={17} color={ready ? colors.success : colors.warning} />
      </Pressable>
    </View>
    <View style={{ borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: colors.glassLine, boxShadow: colors.elevation2 }}>
      <Glass target={target} />
      <LinearGradient colors={['#16375A','#07162D']} start={{x:0,y:0}} end={{x:1,y:1}}
        style={{flexDirection:'row',padding:16,alignItems:'center',gap:12}}>
        <Pressable testID="driver-today-earnings" accessibilityRole="button"
          accessibilityLabel={`Inntekt i dag: ${metrics[0].value}. Åpne inntekt`} onPress={onEarnings} style={{flex:1}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:4}}>
            <Text style={{fontSize:12,color:'#D1E3FF',fontFamily:font.medium}}>Inntekt i dag</Text>
            <V10Icon name="chevR" size={14} color="#CFE1FF"/>
          </View>
          <Text testID="driver-kpi-0" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.55}
            style={{color:valid(summary?.income)?'#65F9D7':'white',fontFamily:font.bold,fontSize:compact?28:36,letterSpacing:-1.3,lineHeight:46,fontVariant:['tabular-nums']}}>{metrics[0].value}</Text>
        </Pressable>
        <View style={{flex:.95,borderLeftWidth:1,borderLeftColor:'#34516A',paddingLeft:12,gap:10}}>
          {metrics.slice(1).map((m,i)=><View key={m.label} accessible accessibilityLabel={`${m.label}: ${m.value}`}
            style={{flexDirection:'row',gap:7,alignItems:'center'}}>
            <V10Icon name={i?'clock':'trip'} size={17} color="#9CBCE3"/>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{flex:1,fontFamily:font.semibold,fontSize:14,color:'white'}}>
              <Text testID={`driver-kpi-${i+1}`} style={{color:'white'}}>{m.value}</Text>{i?'':' turer'}
            </Text>
          </View>)}
        </View>
      </LinearGradient>
    </View>
  </View>;
}

export function DriverWaitingCard({ connected, gpsReady, plate, target, onHeight }: {
  connected: boolean; gpsReady: boolean; plate?: string; target?: RefObject<View | null>; onHeight?: (height: number) => void;
}) {
  useColorTheme();
  const ready = connected && gpsReady;
  return <View testID="driver-online-status" onLayout={event => onHeight?.(event.nativeEvent.layout.height)}
    style={{ borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: colors.glassLine, boxShadow: colors.elevation2 }}>
    <Glass target={target} />
    <View style={{ padding: 18, gap: 6 }}>
      <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
        <V10Entrance pop key={String(ready)} style={{width:40,height:40,alignItems:'center',justifyContent:'center',
          borderRadius:20, borderWidth:1, borderColor:ready?colors.success:colors.warning,backgroundColor:ready?colors.positiveSoft:colors.warningSoft}}>
          <V10Icon name="navigation" color={ready?colors.success:colors.warning} size={22}/>
        </V10Entrance>
      <Text accessibilityLiveRegion="polite" style={{ fontFamily: font.bold, color: colors.text, flex:1, fontSize: 22, lineHeight: 27, letterSpacing:-.58 }}>
        {ready ? 'Venter på neste tur' : connected ? 'Finner GPS-posisjonen…' : 'Kobler til SNAR…'}
      </Text>
      </View>
      <Text style={{ fontFamily: font.body, fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>
        {ready ? 'Vi varsler deg når en tur er klar.' : 'Turforespørsler krever oppdatert forbindelse og posisjon.'}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent:'space-between',gap: 10, paddingTop: 12, marginTop: 6, borderTopWidth: 1, borderTopColor: colors.lineStrong }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}><V10Icon name="locate" size={19} color={gpsReady ? colors.success : colors.warning} />
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{gpsReady ? 'GPS aktiv' : 'GPS avventer'}</Text></View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }}><V10Icon name="vehicle" size={19} color={colors.textSecondary} />
          <Text numberOfLines={1} style={{ color:plate?'#0C1D32':colors.textSecondary, fontFamily:font.bold,backgroundColor:plate?'#F2F7FF':'transparent',paddingVertical:3,paddingHorizontal:8,borderRadius:5,letterSpacing:1,fontSize:13,flexShrink:1 }}>{plate || 'Bil ikke tilordnet'}</Text></View>
      </View>
    </View>
  </View>;
}
