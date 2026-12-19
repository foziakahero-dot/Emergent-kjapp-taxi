import { StudioHeader } from '@/src/components/VehicleStudio';
import { V10Action, v10 } from '@/src/components/V10UI';
import { Text, TextInput } from '@/src/components/Typography';
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/src/context/AuthContext';
import { colors, font, useColorTheme, themedStyles } from '@/src/theme';
import { Icon } from '@/src/components/Icon';
import { apiError } from '@/src/lib/format';

export default function DriverLogin() {
  useColorTheme();
  const { login, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const busy = useRef(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (busy.current) return;
    if (!identifier.trim() || !password) { setError('Skriv inn e-post eller telefonnummer og passord.'); return; }
    busy.current = true; setError(''); setLoading(true);
    try {
      const res = await login(identifier.trim(), password);
      await finishLogin(res);
    } catch (e: any) {
      setError(e?.response?.status === 401
        ? 'Vi finner ingen aktiv sjåførkonto med disse opplysningene. Sjekk brukernavn og passord.'
        : apiError(e));
    }
    finally { busy.current = false; setLoading(false); }
  };
  const finishLogin = async (res: any) => {
      if (!res) return;
      if (res?.twofa_required) { setError('Kontoen krever tofaktor — logg inn via web-portalen.'); return; }
      if (res?.role !== 'driver') { await logout(); setError('Denne kontoen er ikke en SNAR-sjåførkonto.'); return; }
      if (res?.approved !== true) {
        await logout(); setError('Sjåførkontoen din venter fortsatt på godkjenning. Du får tilgang når dokumentene og kontoen er godkjent.'); return;
      }
      if (res?.legal_accepted !== true) { router.replace('/driver-legal-consent'); return; }
      const identityGate = res?.identity_verification_required === true || res?.identity_recheck_required === true;
      router.replace(identityGate ? '/driver-approval' : '/(driver)/home');
  };
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingBottom: Math.max(40, insets.bottom + 6) }]}>
      <StudioHeader top={insets.top} />
      <Text style={s.title}>Klar for neste tur?</Text>
      <Text style={s.subtitle}>Logg inn med sjåførkontoen din.</Text>
      <View style={s.fields}>
        <View style={s.field}><Icon name="mail" size={20} color={colors.textSecondary} /><TextInput accessibilityLabel="E-post eller telefon" testID="driver-login-identifier" placeholder="E-post eller telefon" autoCapitalize="none" autoCorrect={false} returnKeyType="next" value={identifier} onChangeText={setIdentifier} autoComplete="username" editable={!loading} placeholderTextColor={colors.textMuted} style={s.input} /></View>
        <View style={s.field}><Icon name="lock" size={20} color={colors.textSecondary} /><TextInput accessibilityLabel="Passord" testID="driver-login-password" placeholder="Passord" secureTextEntry={!show} value={password} onChangeText={setPassword} autoComplete="current-password" editable={!loading} placeholderTextColor={colors.textMuted} style={s.input} onSubmitEditing={() => void submit()} returnKeyType="go" />
          <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Skjul passord' : 'Vis passord'} disabled={loading} onPress={() => setShow(v => !v)} style={s.reveal} testID="driver-login-toggle-password"><Icon name={show ? 'eye-off' : 'eye'} size={20} color={colors.textSecondary} /></Pressable>
        </View>
      </View>
      {error ? <Text accessibilityRole="alert" style={s.error} testID="driver-login-error">{error}</Text> : null}
      <View style={{ marginTop: 12 }}>
        <V10Action label="Logg inn" height={58} busy={loading} onPress={() => void submit()} testID="driver-login-submit" />
      </View>
      <Pressable accessibilityRole="button" disabled={loading} onPress={() => router.push('/forgot-password')} style={s.forgot} testID="driver-login-forgot-password"><Text style={s.forgotText}>Glemt passord?</Text></Pressable>
      <View style={s.footer}>
        <Text style={s.note}>Ny sjåfør? Registrer deg via invitasjonen fra løyvehaveren.</Text>
        <Text style={[s.note, { marginTop: 4 }]}>Første innlogging og nye telefoner kan kreve selfie-kontroll.</Text>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}
const s = themedStyles(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg }, content: { flexGrow: 1, paddingHorizontal: 24 },
  title: { fontFamily: font.bold, fontSize: 33, lineHeight: 39, letterSpacing: -1.25, marginTop: 8, textAlign: 'left', color: colors.text },
  subtitle: { fontSize: 14, lineHeight: 20, letterSpacing: -.154, color: colors.textSecondary, marginTop: 6, textAlign: 'left' },
  fields: { marginTop: 20, gap: 10 },
  field: { flexDirection: 'row', alignItems: 'center', minHeight: 60, borderRadius: 16, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.cardSubtle, gap: 12, paddingHorizontal: 16 },
  input: { flex: 1, fontSize: 16, lineHeight: 24, paddingVertical: 16, color: colors.text },
  reveal: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  forgot: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  forgotText: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20, marginTop: 12 },
  footer: { marginTop: 'auto', paddingTop: 18 }, note: { fontSize: 12, lineHeight: 16, color: colors.textMuted, textAlign: 'center' },
}));
