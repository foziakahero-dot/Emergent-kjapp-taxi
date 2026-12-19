import { V10Entrance } from './V10Entrance';
import React, { useEffect, useRef, type RefObject } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './Typography';
import { V10Icon } from './V10Icon';
import { useReducedMotion } from './Motion';
import { LinearGradient } from 'expo-linear-gradient';
import type { DockItem } from './snar10/Dock';
import { dockBottom } from '@/src/theme/snar10';
import { font, useColorTheme } from '@/src/theme';

type Props = {
  items: DockItem[]; active?: string; onSelect: (id: string) => void;
  onLongPress?: (id: string) => void; target?: RefObject<View | null>;
};

/** Customer-only navigation; keeps the existing routes, events and Driver dock. */
export function CustomerDock({ items, active, onSelect, onLongPress }: Props) {
  useColorTheme();
  const insets = useSafeAreaInsets();
  return <V10Entrance pop delay={85} testID="customer-dock" style={{ position: 'absolute', left: 16, right: 16,
    bottom: dockBottom(insets.bottom), borderRadius: 38, boxShadow: "0 12px 25px -8px rgba(0,19,60,.43)", zIndex: 40 }}>
    <View style={{ minHeight: 68, borderRadius: 38, overflow: 'hidden', borderWidth: 1,
      backgroundColor:"#091D35",borderColor:"#203955", padding: 6, flexDirection: 'row', gap: 6, alignItems: 'stretch' }}>
      <LinearGradient colors={["#142F50","#041127"]} style={StyleSheet.absoluteFill} pointerEvents="none"/>
      {items.map(item => <CustomerTab key={item.id} item={item} selected={item.id === active}
        onPress={() => onSelect(item.id)} onLongPress={() => onLongPress?.(item.id)} />)}
    </View>
  </V10Entrance>;
}

function CustomerTab({ item, selected, onPress, onLongPress }: {
  item: DockItem; selected: boolean; onPress: () => void; onLongPress: () => void;
}) {
  useColorTheme();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(selected ? 1 : 0)).current;
  useEffect(() => {
    progress.stopAnimation();
    if (reduced) { progress.setValue(selected ? 1 : 0); return; }
    const animation = Animated.timing(progress, { toValue: selected ? 1 : 0,
      duration: 290, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [selected, reduced, progress]);
  return <Pressable testID={item.testID ?? `tab-${item.id}`} accessibilityRole="tab"
    accessibilityLabel={item.accessibilityLabel ?? item.label} accessibilityState={{ selected }}
    onPress={onPress} onLongPress={onLongPress}
    style={({ pressed }) => ({ flex: selected ? 1.25 : 1, minWidth: 48, minHeight: 55, borderRadius: 30, flexDirection:'row',
      alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 5,
      opacity: pressed ? .72 : 1 })}>
    <Animated.View testID={selected ? `dock-active-${item.id}` : undefined} pointerEvents="none"
      style={[StyleSheet.absoluteFill, {borderRadius: 30, backgroundColor: '#CB072B', opacity:progress,
        boxShadow:'0 4px 14px -4px rgba(252,20,54,.6)',
        transform: [{scale:progress.interpolate({inputRange:[0,1], outputRange:[.75,1]})}]}]}>
      <LinearGradient colors={['#FA2241','#BD001E']} start={{x:0,y:0}} end={{x:.95,y:1}}
        style={[StyleSheet.absoluteFill, {borderRadius:30,borderWidth:1,borderColor:'rgba(255,255,255,.25)'}]}/>
    </Animated.View>
    <Animated.View pointerEvents="none" style={{transform:[{translateY:progress.interpolate({inputRange:[0,.55,1],outputRange:[0,-5,0]})}]}}>
      <V10Icon name={item.icon} size={22} color={selected ? '#FFF' : '#C2D4ED'}/>
    </Animated.View>
    <Text numberOfLines={1} maxFontSizeMultiplier={1.35} style={{flexShrink:1, fontSize:13, lineHeight:18,
      fontFamily:selected ? font.bold : font.medium,color:selected ? '#FFF' : '#D6E2F6'}}>{item.label}</Text>
  </Pressable>;
}
