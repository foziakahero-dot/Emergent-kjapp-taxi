import React from 'react';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { PositionDot } from './MapMarkers';

type StopKind = 'pickup' | 'dropoff';

// Both map engines draw the same geometry. The centre, not the edge of
// the halo, is the coordinate used by routing and hit testing.
export function StopGlyph({ kind, x = 0, y = 0 }: { kind: StopKind; x?: number; y?: number }) {
  return <G transform={`translate(${x} ${y})`}>
    <Circle r={22} fill="#060B15" opacity={.18} />
    {kind === 'pickup' ? <>
      <Circle r={18} fill="#FF374D" opacity={.28} />
      <Circle r={12.5} fill="#D6062D" stroke="#FFF" strokeWidth={3}/>
      <Circle r={4.3} fill="#FFF" />
    </> : <>
      <Rect x={-14} y={-14} width={28} height={28} rx={8} stroke="#101827" strokeWidth={2} fill="#F7FAFF"/>
      <Path d="M-5 7V-7h10l-2.6 4 2.6 4H-5" stroke="#0E1624" strokeWidth={2.3} fill="#0E1624" strokeLinejoin="round" strokeLinecap="round" />
    </>}
  </G>;
}

export function PointMarker({ kind }: { kind: StopKind | 'user' }) {
  if (kind === 'user') return <PositionDot/>;
  return <Svg width={46} height={46} viewBox="-23 -23 46 46" accessibilityLabel={kind === 'pickup' ? 'Hentested' : 'Reisemål'}>
    <StopGlyph kind={kind}/>
  </Svg>;
}
