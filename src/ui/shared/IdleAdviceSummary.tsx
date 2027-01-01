import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '@/core/theme';
import type { IdleAdvisorReturn } from '@/core/services/idleAdvisorLink';

export default function IdleAdviceSummary({ advice, onOpen }: { advice?: IdleAdvisorReturn | null; onOpen?: () => void }) {
  const fresh = advice && Date.parse(advice.nextRunAt) > Date.now() && Date.now() - Date.parse(advice.calculatedAt) < 30 * 60_000 ? advice : null;
  const title = fresh?.recommendation === 'shutdown' ? 'Shut down' : fresh?.recommendation === 'consider-alternative' ? 'Consider approved alternative' : 'Insufficient data';
  return <View style={s.card}>
    <Text style={s.heading}>PARKED TRUCK · IDLE ADVICE</Text>
    <Text style={s.title}>{title}</Text>
    <Text style={s.text}>{fresh?.reason || 'Set this truck’s next run and check its weather and engine profile in Idle Advisor.'}</Text>
    <Text style={s.meta}>Forecast low: {fresh?.lowF == null ? 'Unavailable' : `${fresh.lowF} °F`} · Parked: {fresh ? `${fresh.parkedHours.toFixed(1)} hr` : 'Unknown'}</Text>
    {onOpen && <Pressable accessibilityRole="button" onPress={onOpen} style={s.link}><Text style={s.linkText}>Open Idle Advisor for details</Text></Pressable>}
  </View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: 'rgba(255,255,255,0.05)', borderColor: colors.border.subtle, borderWidth: 1, borderRadius: radius.md, padding: 12, marginBottom: 16, gap: 5 },
  heading: { color: colors.text.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  title: { color: '#fbbf24', fontSize: 17, fontWeight: '700' },
  text: { color: '#fff', fontSize: 13, lineHeight: 18 },
  meta: { color: colors.text.muted, fontSize: 12 },
  link: { alignSelf: 'flex-start', paddingVertical: 8 },
  linkText: { color: colors.brand.accent, fontSize: 13, fontWeight: '700' },
});
