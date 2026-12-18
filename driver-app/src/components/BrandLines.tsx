import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

// Fine etched lines echo the two chevrons without covering the card text.
export function BrandLines({ color = '#FF6576' }: { color?: string }) {
  return <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
    <Svg width="100%" height="100%" viewBox="0 0 340 176" preserveAspectRatio="xMaxYMid slice">
      {Array.from({length:21}, (_,i) => {
        const x=144+i*8;
        return <Path key={i} d={`M${x} -10 C${x+41} 47 ${x+109} 41 ${x+87} 93 S${x-6} 153 ${x-23} 200`}
          stroke={color} opacity={.05+.012*i} fill="none" strokeWidth={.9}/>;
      })}
    </Svg>
  </View>;
}
