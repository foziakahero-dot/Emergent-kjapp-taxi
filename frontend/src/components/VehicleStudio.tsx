import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { SplashBackground } from './SplashArt';
import { colors, font, useColorTheme } from '@/src/theme';
import { useReducedMotion } from './Motion';
import { Text } from './Typography';
import { BrandBadge } from './BrandBadge';
import { studioFrame, STUDIO_FPS, STUDIO_FRAMES, type StudioKind } from '@/src/lib/studioFrames';

const films = {
  'ai-first': [require('../../assets/vehicles/showroom/snar.webp'), require('../../assets/vehicles/showroom/snar.mp4')],
  premium: [require('../../assets/vehicles/showroom/premium.webp'), require('../../assets/vehicles/showroom/premium.mp4')],
  suv: [require('../../assets/vehicles/showroom/suv.webp'), require('../../assets/vehicles/showroom/suv.mp4')],
  trygg: [require('../../assets/vehicles/showroom/xl.webp'), require('../../assets/vehicles/showroom/xl.mp4')],
};
type Props = { kind: StudioKind; title: string; compact?: boolean };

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
  const maxWidth = props.compact ? Math.min(620, Math.max(288, height * .52)) : Math.min(490, Math.max(280, height * .43));
  return <View style={[styles.viewport, { maxWidth, borderRadius: props.compact ? 0 : 22 }]}>
    {focused && active && <Turntable key={props.kind} {...props} />}
  </View>;
}

function Turntable({ kind, title, compact }: Props) {
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [angle, setAngle] = useState(0);
  const width = useRef(1), origin = useRef(0), lastSeek = useRef(0);
  const [poster, clip] = films[kind];
  const player = useVideoPlayer(clip, p => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
    p.timeUpdateEventInterval = .25;
  });
  useEffect(() => {
    const onStatus = ({ status }: { status: string }) => {
      if (status === 'error') setFailed(true);
    };
    onStatus(player);
    const status = player.addListener('statusChange', onStatus);
    const time = player.addListener('timeUpdate', e => setAngle(studioFrame(e.currentTime * STUDIO_FPS)));
    return () => { status.remove(); time.remove(); };
  }, [player]);
  useEffect(() => {
    if (failed || reduced || paused) player.pause();
    else player.play();
  }, [player, failed, paused, reduced]);
  const seek = useCallback((frame: number) => {
    const at = studioFrame(frame);
    player.currentTime = at / STUDIO_FPS;
    setAngle(at);
  }, [player]);
  const step = (dir: number) => {
    player.pause();
    setPaused(true);
    seek(player.currentTime * STUDIO_FPS + dir * STUDIO_FRAMES / 12);
  };
  const pan = useMemo(() => {
    const drag = (dx: number) => seek(origin.current + STUDIO_FRAMES * dx / width.current);
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 7 && Math.abs(g.dx) > Math.abs(g.dy) * 1.35,
      onPanResponderGrant: () => {
        player.pause();
        setPaused(true);
        origin.current = player.currentTime * STUDIO_FPS;
        lastSeek.current = 0;
      },
      onPanResponderMove: (_, g) => {
        const now = Date.now();
        if (now - lastSeek.current >= 48) { lastSeek.current = now; drag(g.dx); }
      },
      onPanResponderRelease: (_, g) => drag(g.dx),
    });
  }, [player, seek]);
  return <View style={StyleSheet.absoluteFill} onLayout={e => { width.current = Math.max(1, e.nativeEvent.layout.width); }}>
    {!failed && <VideoView style={StyleSheet.absoluteFill} player={player} contentFit="contain" surfaceType="textureView"
      pointerEvents="none" nativeControls={false} allowsPictureInPicture={false} onFirstFrameRender={() => setVisible(true)} />}
    {(!visible || failed) && <Image source={poster} style={StyleSheet.absoluteFill} contentFit="contain" accessible={false} transition={0}/>}
    {!failed && <>
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers} testID="vehicle-spin" accessible
        accessibilityRole="adjustable" accessibilityLabel={`Roter ${title}, illustrasjon av biltype`}
        accessibilityValue={{min:0, max:STUDIO_FRAMES-1, now:angle, text:`${Math.round(angle*360/STUDIO_FRAMES)} grader`}}
        accessibilityActions={[{name:'increment'}, {name:'decrement'}]}
        onAccessibilityAction={e => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}/>
      <View style={[styles.controls, compact && { top: 8, right: 16 }]} pointerEvents="box-none">
        {!compact && <Pressable style={styles.key} accessibilityRole="button" accessibilityLabel="Roter til venstre" onPress={() => step(-1)}><Text style={styles.controlText}>←</Text></Pressable>}
        <Pressable testID="vehicle-turntable" style={styles.key} disabled={reduced} accessibilityRole="button"
          accessibilityLabel={reduced ? 'Dra for å rotere' : paused ? 'Start rotasjon' : 'Sett rotasjon på pause'} onPress={() => setPaused(v => !v)}>
          <View style={styles.capsule}>
            {reduced ? null : paused ? (
              <View style={{width:0,height:0,borderLeftWidth:9,borderTopWidth:5,borderBottomWidth:5,borderColor:'transparent',borderLeftColor:'#fff'}}/>
            ) : (
              <View style={{width:8,height:10,borderLeftWidth:2.5,borderRightWidth:2.5,borderColor:'#fff'}}/>
            )}
            <Text style={{fontFamily:font.semibold, fontSize:12, color:'#fff'}}>{reduced ? 'Dra · ' : ''}360°</Text>
          </View>
        </Pressable>
        {!compact && <Pressable style={styles.key} accessibilityRole="button" accessibilityLabel="Roter til høyre" onPress={() => step(1)}><Text style={styles.controlText}>→</Text></Pressable>}
      </View>
    </>}
  </View>;
}

export function StudioHeader({ top, simple = false, kind = 'premium' }: { top: number; simple?: boolean; kind?: StudioKind }) {
  useColorTheme();
  const { height } = useWindowDimensions();
  const [car, setCar] = useState(false);
  const small = simple || height < 490;
  const expanded = car && !small;
  const ink = expanded ? 'white' : '#071C35';
  const pad = Math.max(22, top + 8);
  return <View style={{ marginHorizontal:-24, overflow:'hidden', backgroundColor:expanded ? '#08080A' : colors.bg,
    minHeight:small ? pad + 60 : expanded ? undefined : Math.max(pad + 160, Math.min(420, height * .38)) }}>
    {!small && !expanded && <SplashBackground />}
    <View style={{ flexDirection:'row', alignItems:'center', paddingHorizontal:24, gap:9, paddingTop:pad, paddingBottom:8 }}>
      <BrandBadge size={40}/>
      <Text maxFontSizeMultiplier={1.25} style={{color:small ? colors.text : ink,fontFamily:font.extraBold,fontSize:30,letterSpacing:-1.3}}>SNAR</Text>
      <View style={{flex:1}} />
      {!small && <Pressable testID="studio-toggle" accessibilityRole="button" accessibilityState={{expanded}}
        accessibilityLabel={expanded ? 'Vis Oslo' : 'Vis bil i 360 grader'} onPress={() => setCar(v => !v)}
        style={{minHeight:46,justifyContent:'center'}}>
        <View style={{paddingHorizontal:13,paddingVertical:8,borderRadius:20,borderWidth:1,borderColor:'rgba(255,255,255,.5)',backgroundColor:'rgba(10,26,52,.85)'}}>
          <Text style={{color:'white',fontFamily:font.semibold,fontSize:14}}>{expanded ? 'Oslo' : '360°'}</Text>
        </View>
      </Pressable>}
    </View>
    {expanded && <VehicleStudio compact kind={kind} title={kind === 'premium' ? 'Premium' : 'SNAR'}/>}
    {!small && <View pointerEvents="none" style={{position:'absolute',bottom:-1,left:0,right:0,height:26,borderTopLeftRadius:32,borderTopRightRadius:32,backgroundColor:colors.bg}}/>}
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
      <VehicleStudio key={active.type} kind={active.type} title={active.name}/>
      <View style={styles.summary}>
        <Text style={{ fontFamily:font.bold, flexShrink:1, fontSize:28, color:colors.text, letterSpacing:-1 }}>{active.name}</Text>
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
          style={[styles.choice, {backgroundColor:checked ? colors.accentSoft : colors.cardSubtle, opacity:item.disabled ? .62 : 1,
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
  viewport:{ alignSelf:'center', width:'100%', aspectRatio:1536/1140, overflow:'hidden', backgroundColor:'#08080a' },
  controls:{position:'absolute',top:0,right:4,flexDirection:'row',alignItems:'center'},
  key:{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'},
  capsule:{flexDirection:'row',alignItems:'center',gap:8,borderWidth:1,borderColor:'rgba(255,255,255,.21)',paddingHorizontal:11,paddingVertical:6,borderRadius:18,backgroundColor:'rgba(8,8,10,.78)'},
  controlText:{fontFamily:font.bold,fontSize:18,color:'#fff',textShadowColor:'#000',textShadowRadius:4},
  summary:{ flexDirection:'row', justifyContent:'space-between', flexWrap:'wrap', gap:6, alignItems:'baseline' },
  choices:{ flexDirection:'row', gap:5, flexWrap:'wrap' },
  choice:{ minWidth:62, flexBasis:'auto', minHeight:72, borderRadius:16, borderWidth:1.5, padding:6, gap:3, justifyContent:'center' },
  selected:{ width:18, height:3, alignSelf:'center', borderRadius:2 },
});
