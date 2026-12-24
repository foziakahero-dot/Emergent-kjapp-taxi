import React from 'react';
import { View } from 'react-native';
import { V10Entrance } from './V10Entrance';
import { Text } from '@/src/components/Typography';
import { colors, font, useColorTheme } from '@/src/theme';
import { v10 } from '@/src/components/V10UI';

export function DriverWeekChart({ days }: { days: { date?: string; income?: number }[] }) {
  useColorTheme();
  const values = days.map(d => d.income).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  if (!values.length) return <Text style={v10.secondary}>Ingen grafdata tilgjengelig.</Text>;
  const max = Math.max(1, ...values);
  return <View accessibilityLabel="Bekreftet inntekt per dag" style={{flexDirection:'row', alignItems:'flex-end', gap:6}}>
    {days.map((day, index) => {
      const date = new Date(`${day.date || ''}T12:00:00Z`);
      const label = Number.isFinite(date.getTime()) ? date.toLocaleDateString('nb-NO',{weekday:'short',timeZone:'UTC'}).replace('.','') : '—';
      const amount = typeof day.income === 'number' && Number.isFinite(day.income) ? day.income : null;
      const current = index === days.length - 1;
      return <V10Entrance delay={Math.min(6,index)*55} key={day.date || index} accessible accessibilityLabel={`${day.date || 'Dag'}, ${amount == null ? 'mangler data' : `${amount} kroner`}`}
        style={{flex:1, minWidth:0, alignItems:'center', gap:8}}>
        <View style={{width:'57%', height:98, justifyContent:'flex-end', borderRadius:18, backgroundColor:colors.cardSubtle, overflow:'hidden'}}>
          {amount == null ? <Text style={[v10.caption,{textAlign:'center'}]}>—</Text> :
            <View style={{height:amount > 0 ? `${Math.max(3, amount/max*100)}%` : 1, borderRadius:18,
              backgroundColor:current ? colors.success : colors.textSecondary}}/>}
        </View>
        <Text maxFontSizeMultiplier={1.3} style={[v10.caption,{fontFamily:font.semibold,color:current ? colors.success : colors.textSecondary}]}>{label}</Text>
      </V10Entrance>;
    })}
  </View>;
}
