import { BrandLines } from '@/src/components/BrandLines';
import { WebWalletSetup } from '@/src/components/WebWalletSetup';
import { ApplePaySetupButton } from '@/src/components/ApplePaySetupButton';
import { GooglePaySetupButton } from '@/src/components/GooglePaySetupButton';
import { V10Entrance } from '@/src/components/V10Entrance';
import { Text } from '@/src/components/Typography';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { colors, font, useColorTheme } from '@/src/theme';
import { V10Icon } from '@/src/components/V10Icon';
import { V10Action, V10Badge, V10Group, V10Header, V10Row, V10Screen, V10Section, V10State, v10 } from '@/src/components/V10UI';
import { FigmaGradient } from '@/src/components/FigmaGradient';
import { confirmedPaymentMethod } from '@/src/components/BookingPrimitives';
import { useAuth } from '@/src/context/AuthContext';
import { Loader } from '@/src/components/ui';
import { paymentApi } from '@/src/lib/api';
import { apiError } from '@/src/lib/format';
import { nativeWalletAvailability, setupNativePaymentMethod } from '@/src/lib/nativePayment';
import { PaymentPreferenceSection } from '@/src/components/PaymentPreferenceSection';
import { usePaymentPreference } from '@/src/lib/usePaymentPreference';

const CHECKOUT_ORIGIN = Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin ? window.location.origin : (process.env.EXPO_PUBLIC_CHECKOUT_ORIGIN || 'https://snarapp.no');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function PaymentMethods() {
  useColorTheme();
  const { setup, session_id } = useLocalSearchParams<{ setup?: string; session_id?: string }>();
  const { user } = useAuth();
  const preference = usePaymentPreference(user?.id);
  const router = useRouter();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const operation = useRef(false), handledSetup = useRef<string | null>(null), mounted = useRef(true), account = useRef(user?.id);
  account.current = user?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && account.current === user?.id;
  const methodsKey = ['payment-methods', user?.id];

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: methodsKey, queryFn: paymentApi.list, enabled: !!user?.id });
  const { data: nativeConfig, isSuccess: configReady } = useQuery({ queryKey: ['native-payment-config'], queryFn: paymentApi.nativeConfig });
  const { data: wallet } = useQuery({ queryKey: ['native-wallet', user?.id],
    queryFn: () => nativeWalletAvailability(nativeConfig), enabled: !!user?.id && !!nativeConfig });
  const methods = data?.payment_methods || data?.methods || (Array.isArray(data) ? data : []);

  const verifySetup = async (sessionId: string) => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        const result = await paymentApi.cardSetupStatus(sessionId);
        if (result?.ready === true) {
          await qc.invalidateQueries({ queryKey: methodsKey });
          if (!current()) return;
          if (result?.verified === true) {
            setNotice('Kortet er klart til bruk.');
            setError('');
          } else {
            setError('Kortet ble ikke verifisert av Stripe. Prøv et annet kort.');
          }
          return;
        }
      } catch {}
      await sleep(1200);
    }
    if (current()) setError('Vi venter på kortbekreftelsen. Sjekk Betalingsmåter igjen om litt.');
  };

  useEffect(() => {
    if (setup === 'success' && session_id && handledSetup.current !== session_id && !operation.current) {
      handledSetup.current = session_id; operation.current = true; setBusy(true);
      void verifySetup(session_id).finally(() => { operation.current = false; if (current()) setBusy(false); });
    } else if (setup === 'cancel') {
      setNotice('Kortverifiseringen ble avbrutt. Ingen kortdata ble lagret.');
    }
  }, [setup, session_id]);

  const remove = async (id: string) => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError('');
    try {
      const confirmed = await paymentApi.remove(id);
      if (confirmed?.deleted !== true) throw new Error('Kortet ble ikke bekreftet fjernet.');
      await qc.invalidateQueries({ queryKey: methodsKey });
    } catch (error) { if (current()) setError(apiError(error)); }
    finally { operation.current = false; if (current()) setBusy(false); }
  };

  const addStripeCard = async (walletRequired = false) => {
    if (operation.current) return;
    operation.current = true; setBusy(true);
    setNotice('');
    setError('');
    try {
      if (Platform.OS !== 'web') {
        const card = await setupNativePaymentMethod(walletRequired);
        if (card) {
          if (!current()) return;
          if (walletRequired) {
            const selected = await paymentApi.setDefault(card.id);
            if (selected.default_payment_method_id !== card.id) throw new Error('Vi kunne ikke bekrefte hvilken betalingsmåte som er valgt.');
            await preference.save('card');
          }
          await qc.invalidateQueries({ queryKey: methodsKey });
          if (current()) setNotice(card.wallet === 'google_pay' ? 'Google Pay er lagret og valgt for kommende turer.' : 'Betalingskortet er verifisert og klart for bestilling.');
        } else if (current()) setNotice('Kortverifiseringen ble avbrutt.');
        return;
      }
      const { checkout_url, session_id: stripeSessionId } = await paymentApi.cardSetup(CHECKOUT_ORIGIN);
      if (!checkout_url || !stripeSessionId) throw new Error('Kunne ikke åpne kortbekreftelsen. Prøv igjen.');

      if (typeof window !== 'undefined') window.location.assign(checkout_url);
    } catch (e) {
      if (current()) setError(apiError(e));
    } finally {
      operation.current = false; if (current()) setBusy(false);
    }
  };

  const selectDefault = async (id: string) => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError('');
    try {
      const result = await paymentApi.setDefault(id);
      if (result.default_payment_method_id !== id) throw new Error('Standardkortet ble ikke bekreftet.');
      await preference.save('card');
      await qc.invalidateQueries({ queryKey: methodsKey });
      if (current()) setNotice('Kortet er valgt for neste tur.');
    } catch (error) { if (current()) setError(apiError(error)); }
    finally { operation.current = false; if (current()) setBusy(false); }
  };
  const primary = !isError && confirmedPaymentMethod(methods);
  const others = methods.filter((method: any) => method.id !== primary?.id);
  const verified = (method: any) => confirmedPaymentMethod([method]) != null;
  const expiry = primary && Number.isInteger(primary.exp_month) && primary.exp_month >= 1 && primary.exp_month <= 12 && Number.isInteger(primary.exp_year) ? `${String(primary.exp_month).padStart(2, '0')}/${String(primary.exp_year).slice(-2)}` : null;
  const removeButton = (method: any) => <Pressable disabled={busy} onPress={event => { event?.stopPropagation(); void remove(method.id); }} testID={`pm-remove-${method.id}`} accessibilityRole="button" accessibilityLabel={`Fjern ${method.label || 'betalingskort'} ${method.last4 || ''}`} accessibilityState={{ disabled: busy }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><V10Icon name="x" size={18} color={colors.textMuted} /></Pressable>;
  return <V10Screen testID="payment-methods-screen"><V10Header title="Betalingsmåter" onBack={() => router.back()} /><V10Entrance>
    <PaymentPreferenceSection key={user?.id} userId={user?.id} disabled={busy} configReady={configReady} cashEnabled={nativeConfig?.cash_enabled === true} cardEnabled={nativeConfig?.enabled !== false} />
    {isLoading ? <Loader /> : isError ? <V10State warning icon="wifiOff" title="Kunne ikke hente betalingsmåter" body="Prøv igjen for å se de lagrede kortene dine." action="Prøv igjen" onAction={() => void refetch()} /> : <>
      {notice ? <Text accessibilityLiveRegion="polite" testID="pm-notice" style={[v10.secondary, { marginBottom: 12, color: colors.success }]}>{notice}</Text> : null}
      {error ? <Text accessibilityRole="alert" testID="pm-error" style={[v10.secondary, { marginBottom: 12, color: colors.danger }]}>{error}</Text> : null}
      {primary ? <FigmaGradient angle={135} colors={['#070D19', '#1F2D47', '#81152F']} style={{ minHeight: 190, gap:20, borderWidth:1, borderColor:colors.lineStrong, borderRadius: 24, padding: 20, justifyContent: 'space-between', overflow: 'hidden', boxShadow: colors.elevation2 }} testID="payment-primary-card">
        <BrandLines color="#FFB2B8"/>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: '#fff', opacity: .7, fontSize: 13 }}>{primary.wallet === 'google_pay' ? 'Google Pay for bestilling' : primary.wallet === 'apple_pay' ? 'Apple Pay for bestilling' : 'Kort for bestilling'}</Text><Text style={{ color: '#fff', fontFamily: font.bold, fontStyle: 'italic', fontSize: 20 }}>{String(primary.label || primary.type || 'Kort').toUpperCase()}</Text></View>
        <Text style={{ color: '#fff', fontFamily: font.medium, fontSize: 19, letterSpacing: 1.25, fontVariant: ['tabular-nums'] }}>•••• •••• •••• {primary.last4 || '—'}</Text><Text style={{ color: '#fff', opacity: .7, fontSize: 13 }}>{expiry ? `Utløper ${expiry}` : 'Verifisert av Stripe'}</Text>
      </FigmaGradient> : <V10State icon="payment" title="Ingen verifiserte kort" body={nativeConfig?.cash_enabled === true ? 'Legg til et kort, eller velg kontant som foretrukket betaling over.' : 'Legg til og verifiser et kort før du bestiller en tur.'} />}
      {primary ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}><V10Badge tone="positive">Verifisert</V10Badge>{removeButton(primary)}</View> : null}
      {others.length ? <V10Section title="Andre kort"><V10Group>{others.map((method: any, index: number) => <V10Row key={method.id} border={index > 0} icon="payment" title={`${method.label || method.type || 'Kort'}${method.last4 ? ` ·· ${method.last4}` : ''}`} subtitle={verified(method) ? 'Trykk for å bruke til neste tur' : 'Bekreft kortet før du bestiller'} onPress={verified(method) ? () => void selectDefault(method.id) : undefined} disabled={busy} right={removeButton(method)} testID={`pm-${method.id}`} />)}</V10Group></V10Section> : null}
      {wallet ? <V10Section title="Betaling på enheten"><Text style={[v10.caption, { marginBottom: 10 }]}>Ved å lagre betalingsmåten godkjenner du at SNAR reserverer avtalt beløp for turer du bestiller, og belaster det endelige turbeløpet når turen er avsluttet.</Text>
        {wallet.kind === 'google' ? <GooglePaySetupButton onPress={() => void addStripeCard(true)} disabled={busy} testID="wallet-native-setup" />
          : <ApplePaySetupButton onPress={() => void addStripeCard(true)} disabled={busy} testID="wallet-native-setup" />}</V10Section> : null}
      {Platform.OS === 'web' ? <WebWalletSetup disabled={busy} onSaved={async card => {
        const selected = await paymentApi.setDefault(card.id);
        if (selected.default_payment_method_id !== card.id) throw new Error('Lommeboken ble ikke valgt.');
        await preference.save('card');
        await qc.invalidateQueries({ queryKey: methodsKey });
      }} /> : null}
      <View style={{ marginTop: 16 }}><V10Action kind="soft" icon="plus" label="Legg til kort" onPress={() => void addStripeCard()} busy={busy} testID="pm-stripe" /></View><Text style={[v10.caption, { marginTop: 12 }]}>Kortopplysninger håndteres av Stripe. SNAR lagrer ikke kortnummer eller CVC. Kort for neste tur bestemmes av det verifiserte standardkortet, eller det nyeste verifiserte kortet.</Text>
    </>}
  </V10Entrance></V10Screen>;
}
