import { Image } from 'expo-image';
import { useTranslation } from '@/src/lib/customerLanguage';
import React from 'react';
import { colors, useColorTheme } from '@/src/theme';
import { V10Entrance } from '@/src/components/V10Entrance';
import { confirmedPaymentMethod, paymentLabel } from '@/src/components/BookingPrimitives';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/src/context/AuthContext';
import { mePlacesApi, paymentApi } from '@/src/lib/api';
import { CustomerPhoto } from '@/src/components/CustomerPhoto';
import { Text } from '@/src/components/Typography';
import { usePaymentPreference } from '@/src/lib/usePaymentPreference';
import { V10Group, V10Row, V10Screen, V10Section, v10 } from '@/src/components/V10UI';

export default function Profile() {
  useColorTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const { user } = useAuth();
  const preference = usePaymentPreference(user?.id);
  const places = useQuery({ queryKey: ['me-places', user?.id], queryFn: mePlacesApi.list, enabled: !!user?.id });
  const methods = useQuery({ queryKey: ['payment-methods', user?.id], queryFn: paymentApi.list, enabled: !!user?.id });
  const records = Array.isArray(places.data?.places) ? places.data.places : [];
  const cards = methods.data?.payment_methods || methods.data?.methods || (Array.isArray(methods.data) ? methods.data : []);
  const primary = !methods.isError && confirmedPaymentMethod(Array.isArray(cards) ? cards : []);
  const initials = (user?.fullName || user?.email || 'S').split(' ').map(part => part[0]).join('').slice(0, 2);
  return <V10Screen dock testID="customer-profile-screen"><V10Entrance>
    <View style={{ flexDirection: 'row', padding: 20, minHeight:146, overflow:'hidden', backgroundColor: '#0A2043', borderWidth: 1, borderColor: colors.line, borderRadius: 24, gap: 16, alignItems: 'center', marginTop: 16, marginBottom: 8 }} testID="profile-card">
      <View pointerEvents="none" style={{position:'absolute',inset:0,opacity:.23}}>
        <Image style={{flex:1}} source={require('../../assets/oslo.webp')} contentFit="cover" accessible={false}/>
      </View>
      <CustomerPhoto initials={initials} size={72} shape="v10" showLabel={false} />
      <View style={{ flex: 1 }}><Text style={[v10.caption,{color:"#DFEBFF",letterSpacing:1.7,marginBottom:6}]}>SNAR</Text><Text style={[v10.title,{color:"#FFF"}]}>{user?.fullName || 'SNAR-bruker'}</Text><Text style={[v10.secondary,{color:"#FFF"}]}>{[user?.phone, user?.email].filter(Boolean).join(' · ')}</Text></View>
    </View>
    <V10Section title={t('Steder')}><V10Group>{([['Hjem', 'home', 'Lagre hjemadressen for å velge den med ett trykk.'], ['Jobb', 'work', 'Lagre jobbadressen for å velge den med ett trykk.']] as const).map(([label, icon, hint], index) => {
      const place = records.find((item: any) => item.label === label);
      return <V10Row key={label} border={index > 0} icon={icon} title={t(label)} subtitle={places.isPending ? t('Henter sted…') : places.isError ? t('Kunne ikke hente stedet') : place?.name || t(hint)} onPress={() => router.push({ pathname: '/saved-places', params: { label } })} testID={`profile-place-${icon}`} />;
    })}<V10Row border icon="destination" title={t('Favorittadresser')} subtitle={t('Lagre andre steder du reiser til ofte.')} onPress={() => router.push('/saved-places')} testID="profile-favorite-places" /></V10Group></V10Section>
    <V10Section title={t("Konto")}><V10Group>
      <V10Row icon={preference.choice === 'cash' ? 'cash' : 'payment'} title={t("Betaling")} subtitle={preference.choice === 'cash' ? t("Kontant · foretrukket betalingsmåte") : methods.isPending ? t("Henter betalingsmåter…") : methods.isError ? t("Åpne for å hente betalingsmåter") : primary ? paymentLabel(primary) : t("Kort eller kontant · velg betalingsmåte")} onPress={() => router.push('/payment-methods')} testID="profile-payments" />
      <V10Row border icon="access" title={t("Tilgjengelighet")} onPress={() => router.push('/customer-accessibility')} testID="profile-accessibility" />
      <V10Row border icon="settings" title={t("Innstillinger")} onPress={() => router.push('/settings')} testID="profile-settings" />
      <V10Row border icon="help" title={t("Support")} onPress={() => router.push('/support')} testID="profile-help" />
      <V10Row border icon="message" title={t("Meldinger")} onPress={() => router.push('/(app)/messages')} testID="profile-messages" />
      <V10Row border icon="ai" title={t('Spør SNAR-assistenten')} onPress={() => router.push('/support-chat')} testID="profile-ai-help" />
    </V10Group></V10Section>
  </V10Entrance></V10Screen>;
}
