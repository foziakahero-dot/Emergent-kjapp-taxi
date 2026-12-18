import { V10Entrance } from '@/src/components/V10Entrance';
import { Text } from '@/src/components/Typography';
import React, { useEffect } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/src/context/AuthContext';
import { colors, font, makeStyles, useColorTheme } from '@/src/theme';
import { Button } from '@/src/components/ui';
import { SplashBackground, SplashBrand } from '@/src/components/SplashArt';
import { SnarWordmark } from '@/src/components/SnarWordmark';
import { VehicleStudio } from '@/src/components/VehicleStudio';
import { V10Icon } from '@/src/components/V10Icon';

const isCustomerRole = (role?: string) => !role || role === 'user' || role === 'customer';

export default function Index() {
  useColorTheme();
  const { user, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const s = useStyles();

  useEffect(() => {
    if (user && isCustomerRole(user.role)) {
      router.replace(user.legal_accepted === true ? '/(app)/home' : '/legal-consent');
    }
  }, [user, router]);

  if (user === undefined || (user && isCustomerRole(user.role))) {
    return (
      <View style={[s.splash, { backgroundColor: colors.surfaceInverse }]}>
        <SplashBackground inverse />
        <SplashBrand inverse />
      </View>
    );
  }

  if (user && !isCustomerRole(user.role)) {
    return (
      <View style={[s.splash, { paddingBottom: insets.bottom + 40, paddingTop: insets.top + 24 }]}>
        <View style={s.center}>
          <SplashBrand />
          <Text style={s.title}>Denne kontoen bruker en annen SNAR-app</Text>
          <Text style={s.subtitle}>
            Sjåfører logger inn i SNAR Driver. Admin- og flåtekontoer bruker sine egne portaler.
          </Text>
        </View>
        <Button
          label="Logg ut"
          onPress={async () => {
            await logout();
            router.replace('/login');
          }}
          testID="customer-role-logout"
        />
      </View>
    );
  }

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={[s.onboarding, { paddingTop: Math.max(32, insets.top + 14), paddingBottom: Math.max(40, insets.bottom + 6) }]} testID="onboarding">
      <View style={{ alignItems: 'center', gap: 14 }}>
        <SnarWordmark />
        <VehicleStudio compact kind="ai-first" title="SNAR" />
      </View>
      <V10Entrance><Text style={s.onboardingTitle}>En snar vei hjem.</Text></V10Entrance>
      <View style={s.benefits}>
        <V10Entrance><Benefit icon="car" title="Se ledige biler" detail="Velg hentested for å se biler i nærheten." /></V10Entrance>
        <V10Entrance delay={60}><Benefit icon="clock" title="Se prisen før du bestiller" detail="Du ser også hva eventuell ventetid koster." /></V10Entrance>
        <V10Entrance delay={120}><Benefit icon="sparkles" title="Si hvor du skal" detail="Du kan skrive eller lese inn adressen." /></V10Entrance>
      </View>
      <View style={s.onboardingActions}>
        <Pressable accessibilityRole="button" onPress={() => router.push('/permissions')} testID="onboarding-next" style={s.primaryAction}>
          <Text style={s.primaryActionText}>Kom i gang</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/login')} testID="onboarding-login" style={s.secondaryAction}>
          <Text style={s.secondaryActionText}>Jeg har allerede konto</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function Benefit({ icon, title, detail }: { icon: 'car' | 'clock' | 'sparkles'; title: string; detail: string }) {
  useColorTheme();
  const s = useStyles();
  return <View style={s.benefit}>
    <View style={s.benefitIcon}><V10Icon name={icon === 'car' ? 'vehicle' : icon === 'sparkles' ? 'ai' : icon} size={20} color={colors.text} /></View>
    <View style={{ flex: 1 }}>
      <Text style={s.benefitTitle}>{title}</Text>
      <Text style={s.benefitDetail}>{detail}</Text>
    </View>
  </View>;
}

const useStyles = makeStyles((c) => ({
    splash: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 28, justifyContent: 'center' },
    onboarding: { flexGrow: 1, backgroundColor: 'transparent', paddingHorizontal: 24 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    title: { color: c.text, fontFamily: font.display, fontSize: 24, textAlign: 'center', marginTop: 32 },
    subtitle: { color: c.textSecondary, fontFamily: font.body, fontSize: 16, lineHeight: 24, marginTop: 14, textAlign: 'center' },
    onboardingTitle: { color: c.text, fontFamily: font.bold, fontSize: 34, lineHeight: 40, letterSpacing: -1.35, marginTop: 16 },
    onboardingMuted: { color: c.textMuted, fontFamily: font.semibold, fontSize: 40, lineHeight: 44, letterSpacing: -1.4 },
    benefits: { gap: 14, marginTop: 20 },
    benefit: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
    benefitIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.cardSubtle, alignItems: 'center', justifyContent: 'center' },
    benefitTitle: { color: c.text, fontFamily: font.semibold, fontSize: 16, lineHeight: 22 },
    benefitDetail: { color: c.textSecondary, fontSize: 14, lineHeight: 20, letterSpacing: -0.154 },
    onboardingActions: { marginTop: 'auto', paddingTop: 20, gap: 4 },
    primaryAction: { minHeight: 56, borderRadius: 28, backgroundColor: '#D60925', alignItems: 'center', justifyContent: 'center' },
    primaryActionText: { color: c.accentOn, fontFamily: font.semibold, fontSize: 16, lineHeight: 22 },
    secondaryAction: { minHeight: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    secondaryActionText: { color: c.textSecondary, fontFamily: font.medium, fontSize: 16, lineHeight: 22 }
}));
