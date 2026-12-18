import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { colors, font, useColorTheme } from '@/src/theme';
import { useReducedMotion } from './Motion';
import { Text } from './Typography';
import { V10CategoryImage } from './V10CategoryImage';
import { studioCell, studioFrame, type StudioKind } from '@/src/lib/studioFrames';

const art: Record<StudioKind, number> = {
  'ai-first': require('../../assets/vehicles/showroom/snar.webp'),
  premium: require('../../assets/vehicles/showroom/premium.webp'),
  suv: require('../../assets/vehicles/showroom/suv.webp'),
  trygg: require('../../assets/vehicles/showroom/xl.webp'),
};

type Props = { kind: StudioKind; title: string; compact?: boolean };

// Unmount the large image when another route covers the screen.
export function VehicleStudio(props: Props) {
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => sub.remove();
  }, []);
  const { height } = useWindowDimensions();
  const maxWidth = props.compact ? Math.min(288, height * 0.32) : Math.min(490, height * 0.4);
  return <View style={[styles.viewport, { maxWidth }]}>
    {focused && active && <Turntable {...props} />}
  </View>;
}

function Turntable({ kind, title }: Props) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [angle, setAngle] = useState(0);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState<StudioKind | null>(null);
  const [failure, setFailure] = useState<StudioKind | null>(null);
  const current = useRef(0), origin = useRef(0), dragging = useRef(false);
  const ready = loaded === kind && failure !== kind;
  const rotate = useCallback((n: number) => {
    current.current = studioFrame(n);
    setAngle(current.current);
  }, []);
  useEffect(() => {
    rotate(0);
    dragging.current = false;
    setFailure(null);
  }, [kind, rotate]);
  useEffect(() => {
    if (!ready || reduced || paused) return;
    const timer = setInterval(() => {
      if (!dragging.current) rotate(current.current + 1);
    }, 125);
    return () => clearInterval(timer);
  }, [ready, paused, reduced, rotate]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.35,
    onPanResponderGrant: () => { origin.current = current.current; dragging.current = true; },
    onPanResponderMove: (_, g) => rotate(origin.current + 64 * g.dx / Math.max(1, width)),
    onPanResponderRelease: () => { dragging.current = false; },
    onPanResponderTerminate: () => { dragging.current = false; },
  }), [width, rotate]);
  const { col, row } = studioCell(angle);
  const h = width * 285 / 384;
  const step = (n: number) => { setPaused(true); rotate(current.current + n); };
  return <View onLayout={e => setWidth(e.nativeEvent.layout.width)} style={StyleSheet.absoluteFill}>
    {!ready && <View style={styles.placeholder}><V10CategoryImage kind={kind} selected={false}/></View>}
    <View style={StyleSheet.absoluteFill} {...pan.panHandlers} testID="vehicle-spin"
      accessible accessibilityRole="adjustable" accessibilityLabel={`Roter ${title}, illustrasjon av biltype`}
      accessibilityValue={{ min: 0, max: 63, now: angle, text: `${Math.round(angle * 360 / 64)} grader` }}
      accessibilityActions={[{name:'increment'}, {name:'decrement'}]}
      onAccessibilityAction={e => step(e.nativeEvent.actionName === 'increment' ? 4 : -4)}>
      {width > 0 && failure !== kind && <Image key={kind} source={art[kind]} accessible={false}
        transition={0} cachePolicy="disk" contentFit="fill" allowDownscaling={false}
        onLoad={() => setLoaded(kind)} onError={() => setFailure(kind)}
        style={{ position:'absolute', width:width*8, height:h*8, left:-col*width, top:-row*h }} />}
    </View>
    {ready && <View style={styles.controls} pointerEvents="box-none">
      <Pressable style={styles.key} accessibilityRole="button" accessibilityLabel="Roter til venstre"
        onPress={() => step(-4)}><Text style={styles.controlText}>←</Text></Pressable>
      <Pressable style={styles.key} disabled={reduced} testID="vehicle-turntable"
        accessibilityRole="button" accessibilityLabel={reduced ? 'Manuell rotasjon' : paused ? 'Start rotasjon' : 'Sett rotasjon på pause'}
        onPress={() => setPaused(v => !v)}>
        <Text style={styles.controlText}>{reduced ? 'Dra' : paused ? 'Spill av' : 'Pause'} · 360°</Text>
      </Pressable>
      <Pressable style={styles.key} accessibilityRole="button" accessibilityLabel="Roter til høyre"
        onPress={() => step(4)}><Text style={styles.controlText}>→</Text></Pressable>
    </View>}
  </View>;
}

type Item = { type: StudioKind; name: string; price: string; disabled: boolean; details: string };
export function StudioPicker({ items, selected, onSelect }: {
  items: Item[]; selected: string; onSelect: (type: StudioKind) => void;
}) {
  useColorTheme();
  const active = items.find(item => item.type === selected);
  return <View style={{ gap: 10 }}>
    {active && <>
      <VehicleStudio kind={active.type} title={active.name}/>
      <View style={styles.summary}>
        <Text style={{ fontFamily:font.bold, fontSize:28, color:colors.text, letterSpacing:-1 }}>{active.name}</Text>
        <Text accessibilityLiveRegion="polite" style={{ fontFamily:font.bold, fontSize:23, color:colors.text, fontVariant:['tabular-nums'] }}>{active.price}</Text>
      </View>
      {!!active.details && <Text style={{ fontSize:14,color:colors.textSecondary }}>{active.details}</Text>}
    </>}
    <View accessibilityRole="radiogroup" style={styles.choices}>
      {items.map(item => {
        const checked = item.type === selected;
        return <Pressable key={item.type} testID={`vehicle-${item.type}`} accessibilityRole="radio"
          accessibilityState={{ checked, disabled:item.disabled }} disabled={item.disabled}
          accessibilityLabel={`${item.name}, ${item.price}, ${item.details}`}
          onPress={() => { if (!checked && !item.disabled) onSelect(item.type); }}
          style={[styles.choice, {backgroundColor:checked ? colors.accentSoft : colors.cardSubtle,
            borderColor:checked ? colors.accent : colors.lineStrong, flexGrow:item.type === 'premium' ? 1.6 : 1 }]}>
          <Text style={{fontFamily:font.semibold,fontSize:14,textAlign:'center',color:colors.text}}>
            {item.type==='trygg'?'XL':item.name}
          </Text>
          <Text style={{fontSize:13,textAlign:'center',color:colors.textSecondary}}>{item.price}</Text>
          {checked && <View style={[styles.selected,{backgroundColor:colors.accent}]}/>}
        </Pressable>;
      })}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  viewport: { alignSelf:'center', width:'100%', overflow:'hidden', aspectRatio:384/285, backgroundColor:'#08080a', borderRadius:22 },
  placeholder: { position:'absolute', left:0, top:0, right:0, bottom:0, alignItems:'center', justifyContent:'center' },
  controls: { position:'absolute', top:0, right:0, flexDirection:'row', alignItems:'center' },
  key: { minWidth:44, minHeight:44, alignItems:'center', justifyContent:'center' },
  controlText: { color:'#fff', fontFamily:font.semibold, fontSize:13, backgroundColor:'rgba(8,8,10,0.86)', padding:5, borderRadius:12 },
  summary:{ flexDirection:'row', justifyContent:'space-between', flexWrap:'wrap', gap:6, alignItems:'baseline' },
  choices:{ flexDirection:'row', gap:5, flexWrap:'wrap' },
  choice:{ minWidth:62, flexBasis:'auto', minHeight:66, borderRadius:16, borderWidth:1.5, padding:6, gap:3, justifyContent:'center' },
  selected:{ width:18, height:3, alignSelf:'center', borderRadius:2 },
});
