import React, { useEffect, useId, useRef } from 'react';
import { Animated, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { cssEaseOut, useReducedMotion } from '@/src/components/Motion';

export { V10VehicleMarker as MapCar } from './V10VehicleMarker';

export function PositionDot() {
  const id = `position-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    pulse.setValue(0);
    if (reduced) return;
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 2400, easing: cssEaseOut, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
  return <View style={{ width: 22, height: 22 }}>
    <Animated.View style={{ position: 'absolute', inset: 0, opacity: reduced ? 1 : pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }), transform: [{ scale: reduced ? 1 : pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.9] }) }] }}>
      <Svg width={22} height={22}><Defs><RadialGradient id={id}><Stop offset="0" stopColor="#2988FF" stopOpacity={0.6} /><Stop offset="0.7" stopColor="#2988FF" stopOpacity={0} /></RadialGradient></Defs><Circle cx={11} cy={11} r={11} fill={`url(#${id})`} /></Svg>
    </Animated.View>
    <View style={{ position: 'absolute', inset: 2, borderRadius: 99, backgroundColor: '#2988FF', borderWidth: 3, borderColor: '#FFFFFF', boxShadow: '0 0 8px rgba(41,136,255,0.67)' }} />
  </View>;
}
