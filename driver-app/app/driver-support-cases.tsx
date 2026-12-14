import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/src/context/AuthContext';
import { driverSupportApi } from '@/src/lib/api';
import { Text, TextInput } from '@/src/components/Typography';
import { V10Action, V10Group, V10Header, V10Row, V10Screen, v10 } from '@/src/components/V10UI';
import { colors, useColorTheme } from '@/src/theme';

const statuses: Record<string, string> = {
  open: 'Åpen', in_progress: 'Under arbeid',
  waiting_for_user: 'Venter på deg', resolved: 'Løst', closed: 'Lukket',
};

export default function SupportCases() {
  useColorTheme();
  const { user } = useAuth();
  const router = useRouter();
  const { caseId } = useLocalSearchParams<{ caseId?: string }>();
  const id = typeof caseId === 'string' && /^[a-f0-9]{24}$/.test(caseId) ? caseId : '';
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const retry = useRef<{ id: string; text: string; key: string } | null>(null);
  const lifecycle = useRef(false);
  const list = useQuery({ queryKey: ['support-cases', user?.id, page], queryFn: () => driverSupportApi.cases(page), enabled: !!user && !id });
  const detail = useQuery({ queryKey: ['support-case', user?.id, id], queryFn: () => driverSupportApi.case(id), enabled: !!user && !!id, refetchInterval: 15000 });
  const ticket = detail.data;
  const query = id ? detail : list;
  const send = async () => {
    const text = draft.trim();
    if (!text || lifecycle.current) return;
    lifecycle.current = true;
    setBusy(true); setError(false);
    const previous = retry.current;
    const key = previous?.id === id && previous.text === text ? previous.key : `reply_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    retry.current = { id, text, key };
    try {
      await driverSupportApi.reply(id, text, key);
      retry.current = null;
      setDraft('');
      await detail.refetch();
    } catch { setError(true); }
    finally { lifecycle.current = false; setBusy(false); }
  };
  return <V10Screen testID="driver-support-cases">
    <V10Header title={'Mine supportsaker'} onBack={() => {
      if (id) { setDraft(''); setError(false); router.setParams({ caseId: '' }); }
      else if (router.canGoBack()) router.back();
      else router.replace('/driver-assist');
    }} />
    {query.isError ? <V10Action label={'Prøv igjen'} onPress={() => void query.refetch()} /> :
      query.isPending ? <Text style={v10.secondary}>{'Henter saker…'}</Text> :
      id && ticket ? <>
        <Text style={v10.title}>{ticket.subject}</Text>
        <Text style={v10.secondary}>{statuses[ticket.status]} · {ticket.id}</Text>
        {!!ticket.trip_id && <Text style={v10.caption}>{'Tur'} {ticket.trip_id}</Text>}
        <V10Group style={{ marginVertical: 14, padding: 16, gap: 12 }}>
          <Text style={v10.body}>{ticket.body}</Text>
          {ticket.messages.map((message: { id: string; role: string; at: string; text: string }) =>
            <View key={message.id}><Text style={v10.caption}>{message.role === 'support' ? 'SNAR' : 'Du'} · {new Date(message.at).toLocaleString('nb-NO')}</Text><Text style={v10.body}>{message.text}</Text></View>)}
        </V10Group>
        {!['resolved', 'closed'].includes(ticket.status) && <View style={{ gap: 8 }}>
          <TextInput value={draft} onChangeText={setDraft} editable={!busy} multiline maxLength={4000}
            accessibilityLabel={'Svar'} placeholder={'Skriv et svar…'}
            placeholderTextColor={colors.textMuted} style={{ padding: 14, backgroundColor: colors.surface, borderRadius: 14 }} />
          <V10Action label={'Send svar'} disabled={busy || !draft.trim()} busy={busy} onPress={() => void send()} />
        </View>}
        {!!error && <Text accessibilityRole="alert" style={{ color: colors.danger }}>{'Kunne ikke bekrefte svaret. Prøv igjen.'}</Text>}
      </> : <>
        {list.data?.cases?.length ? <V10Group>{list.data.cases.map((item: { id: string; subject: string; status: string }) =>
          <V10Row key={item.id} border icon="message" title={item.subject} subtitle={statuses[item.status]} onPress={() => router.setParams({ caseId: item.id })} />)}</V10Group>
          : <Text style={v10.secondary}>{'Du har ingen supportsaker.'}</Text>}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
          {page > 1 && <V10Action small kind="soft" label={'Forrige'} onPress={() => setPage(page - 1)} />}
          {list.data?.total_pages > page && <V10Action small kind="soft" label={'Neste'} onPress={() => setPage(page + 1)} />}
        </View>
      </>}
  </V10Screen>;
}
