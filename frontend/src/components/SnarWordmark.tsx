import React from 'react';
import { View } from 'react-native';
import { BrandBadge } from './BrandBadge';
import { Text } from '@/src/components/Typography';
import { colors, font, useColorTheme } from '@/src/theme';

/** Wordmark treatment from the approved October 28 screen references. */
export function SnarWordmark() {
  useColorTheme();
  return <View accessibilityLabel="SNAR" accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
    <BrandBadge size={34} />
    <Text style={{ fontFamily: font.bold, fontSize: 25, letterSpacing: 3, color: colors.text }}>SNAR</Text>
  </View>;
}
