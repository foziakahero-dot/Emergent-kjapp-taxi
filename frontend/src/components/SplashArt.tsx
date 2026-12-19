import { Image } from 'expo-image';
import React, { useEffect, useRef } from 'react';
import { useWindowDimensions, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { BrandBadge } from '@/src/components/BrandBadge';
import { Text } from '@/src/components/Typography';
import { useReducedMotion } from '@/src/components/Motion';
import { colors, font, useColorTheme } from '@/src/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export function SplashBackground() {
  const reduced = useReducedMotion();
  const ramp = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { ramp.setValue(1); return; }
    ramp.setValue(0);
    const pass = Animated.timing(ramp, {
      toValue: 1, duration: 1500, easing: Easing.bezier(.28, .48, .49, 1), useNativeDriver: false,
    });
    pass.start();
    return () => pass.stop();
  }, [reduced, ramp]);
  return <View pointerEvents="none" testID="oslo-skyline"
    style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: '#e7effa' }]}>
    <Image source={require('../../assets/oslo.webp')} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} accessible={false}/>
    {!reduced && <Svg width="100%" height="100%" viewBox="0 0 941 1672" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
      {[14, 5].map(width => <AnimatedPath key={width} d="M21 1672 Q42 1505 227 1403 M301 1368 C435 1304 555 1278 569 1203 S794 1122 912 1080 Q996 1040 826 995 Q775 970 960 970"
        fill="none" stroke={width === 5 ? 'white' : '#FF324F'} strokeWidth={width} strokeLinecap="round"
        strokeDasharray={[100, 1520]}
        opacity={ramp.interpolate({inputRange:[0,.08,.83,1],outputRange:[0,.96,.96,0]})}
        strokeDashoffset={ramp.interpolate({inputRange:[0,1],outputRange:[105,-1400]})} />)}
    </Svg>}
  </View>;
}


export function SplashBrand({ inverse = false, label }: { inverse?: boolean; label?: string }) {
  useColorTheme();
  const reduced = useReducedMotion();
  const light = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const wordmark = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    light.setValue(0);
    reveal.setValue(reduced ? 1 : 0);
    wordmark.setValue(reduced ? 1 : 0);
    if (reduced) return;
    const entrance = Animated.parallel([
      Animated.timing(reveal, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.sequence([Animated.delay(120), Animated.timing(wordmark, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true })]),
    ]);
    entrance.start();
    const animation = Animated.sequence([
      Animated.delay(200),
      Animated.timing(light, { toValue: 1, duration: 1130, easing: Easing.bezier(.65, 0, .35, 1), useNativeDriver: false }),
    ]);
    animation.start();
    return () => { animation.stop(); entrance.stop(); };
  }, [light, reveal, wordmark, reduced]);
  const color = inverse ? '#071C35' : colors.text;
  return <View style={{ alignItems: 'center', gap: 12 }}>
    <Animated.View style={{ width: 96, height: 96, borderRadius: 26, boxShadow: '0 14px 26px -7px rgba(194,0,32,.42)', opacity: reveal, transform: [{ translateY: reveal.interpolate({inputRange:[0,1],outputRange:[18,0]}) },{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [.94, 1] }) }] }}>
      <BrandBadge size={96} />
      {!reduced && <Svg pointerEvents="none" width={96} height={96} viewBox="0 0 100 100" style={StyleSheet.absoluteFill}>
        <AnimatedPath d="M28 29l21 21-21 21M53 29l21 21-21 21" fill="none" stroke="#FFFFFF" strokeWidth={3}
          strokeLinecap="round" strokeLinejoin="round" strokeDasharray={[21.4, 142.6]}
          strokeDashoffset={light.interpolate({ inputRange: [0, 1], outputRange: [142.6, -23.76] })}
          opacity={light.interpolate({ inputRange: [0, .85, 1], outputRange: [1, 1, 0] })} />
      </Svg>}
    </Animated.View>
    <Animated.View style={{ alignItems: 'center', opacity: wordmark }}>
      <Text style={{ fontFamily: font.extraBold, fontSize: 42, lineHeight: 48, letterSpacing: -1.7, color }} testID="ob-brand">SNAR</Text>
      {label ? <Text style={{ marginTop: 4, fontFamily: font.medium, fontSize: 12, lineHeight: 16, letterSpacing: 1.68, textTransform: 'uppercase', color: inverse ? '#B1BCCC' : colors.textMuted }}>{label}</Text> : null}
    </Animated.View>
  </View>;
}

export function SplashAction({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  useColorTheme();
  return <Pressable accessibilityRole="button" onPress={onPress} testID={testID}
    style={({ pressed }) => ({ width: '100%', alignItems:'center', minHeight: 60, borderRadius: 21, backgroundColor: '#CE092C', paddingHorizontal: 32, justifyContent: 'center', transform: [{ scale: pressed ? .97 : 1 }] })}>
    <Text style={{ fontFamily: font.semibold, fontSize: 16, lineHeight: 22, color: colors.accentOn }}>{label}</Text>
  </Pressable>;
}

/** The native launch mark hands off to the original animated V10 splash. */
export function LaunchSplash({ onLayout }: { onLayout?: () => void }) {
  const {height} = useWindowDimensions();
  return <View onLayout={onLayout} testID="v10-launch-splash" style={{ flex: 1, alignItems: 'center', paddingTop: Math.max(24, height * .115), backgroundColor: '#0B1A2C' }}>
    <SplashBackground />
    <SplashBrand inverse  />
  </View>;
}
