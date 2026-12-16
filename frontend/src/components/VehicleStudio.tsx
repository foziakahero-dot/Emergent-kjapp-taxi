import React, { useEffect, useRef, useState } from 'react';
import { Modal, PanResponder, Pressable, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { Text } from './Typography';
import { colors, useColorTheme } from '@/src/theme';
import { useReducedMotion } from './Motion';
import { turn } from '@/src/lib/vehicleComparison';
import { V10CategoryImage } from './V10CategoryImage';

const sheets = {
  'ai-first': require('../../assets/vehicles/studio/snar.webp'),
  premium: require('../../assets/vehicles/studio/premium.webp'),
  suv: require('../../assets/vehicles/studio/suv.webp'),
  trygg: require('../../assets/vehicles/studio/xl.webp'),
};
type Kind = keyof typeof sheets;

// Six approach frames followed by a full 24-view turntable, all rendered locally.
function Frame({ kind, width, frame }: { kind: Kind; width: number; frame: number }) {
  const [failed, setFailed] = useState(false);
  const height = Math.round(width * 140 / 240);
  if (failed) return <V10CategoryImage kind={kind} selected={false} />;
  return <View pointerEvents="none" style={{ width, height, overflow: 'hidden' }}>
    <Image source={sheets[kind]} contentFit="fill" transition={0} onError={() => setFailed(true)}
      allowDownscaling={false} style={{ position:'absolute', width: width * 6, height: height * 5,
        left: -(frame % 6) * width, top: -Math.floor(frame / 6) * height }} />
  </View>;
}

export function RideArt({ kind, selected }: { kind: Kind; selected: boolean }) {
  const reduced = useReducedMotion();
  const [frame, setFrame] = useState(selected && reduced ? 6 : 0);
  useEffect(() => {
    if (!selected || reduced) { setFrame(selected ? 6 : 0); return; }
    let start = -1, id = 0;
    const tick = (now: number) => {
      if (start < 0) start = now;
      const n = Math.min(6, Math.floor((now - start) / 45));
      setFrame(n);
      if (n < 6) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [selected, reduced, kind]);
  return <View style={{ width: 92, height: 60, justifyContent:'center' }}>
    <View style={{ position:'absolute', left: 10, bottom: 7, width: 68 + frame, height: 8,
      borderRadius: 30, backgroundColor: selected ? colors.accent : '#000', opacity: .10 + frame * .015 }} />
    <View style={{ transform:[{ translateX: frame * .75 }, { scale: 1 + frame * .016 }] }}>
      <Frame kind={kind} width={87} frame={frame} />
    </View>
  </View>;
}

export function VehicleStudio({ kind, title }: { kind: Kind; title: string }) {
  useColorTheme();
  const [visible, setVisible] = useState(false);
  const [angle, setAngle] = useState(0);
  const current = useRef(0), start = useRef(0);
  const { width, height } = useWindowDimensions();
  const rotate = (n: number) => { current.current = turn(n); setAngle(current.current); };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_,g) => Math.abs(g.dx) > 5 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: () => { start.current = current.current; },
    onPanResponderMove: (_,g) => rotate(start.current + Math.round(g.dx / 12)),
  })).current;
  const button = { paddingHorizontal: 14, minHeight: 46, justifyContent: 'center' as const,
    borderRadius: 16, backgroundColor: colors.accentSoft };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={'Se ' + title + ' i 360 grader'}
      testID="vehicle-turntable" onPress={() => { rotate(0); setVisible(true); }} style={button}>
      <Text style={{ color: colors.text, fontWeight: '600' }}>Se i 360°</Text>
    </Pressable>
    {visible && <Modal transparent animationType="none" onRequestClose={() => setVisible(false)}>
      <View accessibilityViewIsModal style={{ flex:1, justifyContent:'center', alignItems:'center', backgroundColor:'#030913df' }}>
        <View style={{ borderRadius:24, padding:16, alignItems:'center', backgroundColor:colors.surface, maxWidth:'96%' }}>
          <Text style={{ color: colors.text, fontSize:20, fontWeight:'600' }}>{title}</Text>
          <View {...pan.panHandlers} testID="vehicle-spin"><Frame kind={kind} frame={6 + angle}
            width={Math.floor(Math.min(width - 60, 510, Math.max(130,(height - 200)*1.65)))} /></View>
          <Text style={{ color: colors.textSecondary, fontSize:12 }}>Dra for å rotere · Illustrasjon av biltype</Text>
          <View style={{ flexDirection:'row', gap:12, marginTop:14 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Roter mot venstre" style={button} onPress={() => rotate(angle-1)}><Text style={{color:colors.text}}>←</Text></Pressable>
            <Pressable accessibilityRole="button" style={button} onPress={() => setVisible(false)}><Text style={{color:colors.text}}>Lukk</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Roter mot høyre" style={button} onPress={() => rotate(angle+1)}><Text style={{color:colors.text}}>→</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>}
  </>;
}
