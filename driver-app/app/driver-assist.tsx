import React, { useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text, TextInput } from '@/src/components/Typography';
import { V10Action, V10Group, V10Header, V10Row, V10Screen, V10Section, v10 } from '@/src/components/V10UI';
import { apiError, driverSupportApi } from '@/src/lib/api';
import { colors, useColorTheme } from '@/src/theme';

const shortcuts = [
  ['active_trip', 'Aktivt oppdrag'], ['payout', 'Betaling, provisjon og oppgjør'],
  ['navigation', 'GPS og navigasjon'], ['documents', 'Dokumenter og konto'],
];

export default function DriverAssist() {
  useColorTheme();
  const router = useRouter();
  const session = useRef(`driver-support-${Date.now()}`).current;
  const lock = useRef(false);
  const [draft, setDraft] = useState('');
  const [topic, setTopic] = useState('');
  const [messages, setMessages] = useState<{ user: string; reply: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (text: string, category?: string, human = false) => {
    const value = text.trim();
    if (lock.current || !value) return;
    lock.current = true;
    setBusy(true); setError('');
    try {
      const result = human
        ? await driverSupportApi.createCase(value, session, category || 'dispatch')
        : await driverSupportApi.chat(value, session, category);
      setMessages(history => [...history, {
        user: value, reply: human ? `Driftssentralen har mottatt sak ${result.ticket_id}.` : result.reply,
      }]);
      if (human || !category) setDraft('');
      if (human) setTopic('');
    } catch (e) { setError(apiError(e)); }
    finally { lock.current = false; setBusy(false); }
  };

  return <V10Screen testID="driver-snar-assist">
    <V10Header title="SNAR Assist Driver" onBack={() => router.canGoBack() ? router.back() : router.replace('/(driver)/profile')} />
    <Text style={v10.secondary}>AI-assistent for sjåfører. Ved akutt fare, ring 112.</Text>
    <V10Section title="Hva trenger du hjelp med?"><V10Group>
      {shortcuts.map(([id, label]) => <V10Row key={id} border icon="message" title={label} disabled={busy} onPress={() => void send(label, id)} />)}
    </V10Group></V10Section>
    <V10Section title="Driftssentralen"><V10Group>
      <V10Row icon="messages" title="Mine supportsaker" onPress={() => router.push('/driver-support-cases')} />
      <V10Row border icon="message" title="Skriv direkte til driftssentralen" disabled={busy} onPress={() => setTopic('dispatch')} />
      <V10Row border icon="message" title="Rapporter en kundehendelse" disabled={busy} onPress={() => setTopic('complaint')} />
      <V10Row border icon="warning" title="Meld en sikkerhetshendelse" disabled={busy} onPress={() => setTopic('safety')} />
      {topic === 'safety' && <V10Row border icon="phone" title="Ring 112 ved akutt fare" onPress={() => void Linking.openURL('tel:112').catch(() => setError('Ring 112 fra telefonen.'))} />}
    </V10Group></V10Section>
    {messages.map((entry, index) => <V10Group key={index} style={{ marginTop: 10, padding: 14, gap: 6 }}>
      <Text style={v10.caption}>{entry.user}</Text><Text style={v10.body}>{entry.reply}</Text>
    </V10Group>)}
    <V10Section title={topic === 'safety' ? 'Beskriv hendelsen' : topic ? 'Melding til driftssentralen' : 'Spør AI-assistenten'}>
      <View style={{ gap: 10 }}>
        <TextInput multiline value={draft} onChangeText={setDraft} editable={!busy} maxLength={4000}
          accessibilityLabel="Melding" placeholder="Skriv her…" placeholderTextColor={colors.textMuted}
          style={{ padding: 14, borderRadius: 14, backgroundColor: colors.surface }} />
        {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text> : null}
        <V10Action label={topic ? 'Send til driftssentralen' : 'Spør assistenten'} busy={busy}
          disabled={busy || (topic ? draft.trim().length < 10 : !draft.trim())}
          onPress={() => void send(draft, topic || undefined, !!topic)} />
        {topic ? <V10Action kind="soft" label="Tilbake til AI-chat" disabled={busy} onPress={() => setTopic('')} /> : null}
      </View>
    </V10Section>
  </V10Screen>;
}
