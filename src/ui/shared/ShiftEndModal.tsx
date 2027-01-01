// ShiftEndModal — simple confirmation to start return drive.
// No odometer here — that moves to ShiftArrivalModal (you don't know
// end odometer until you've driven back to the yard).

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  ScrollView,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { colors, radius } from '@/core/theme';
import type { IdleAdvisorReturn } from '@/core/services/idleAdvisorLink';

interface ShiftEndModalProps {
  visible: boolean;
  onClose: () => void;
  onReturnToYard: () => void;
  onAlreadyAtYard: () => void;
  shiftStartTime: string | null;
  busy?: boolean;
  error?: string | null;
  idleAdvice?: IdleAdvisorReturn | null;
  onOpenIdleAdvisor?: () => void;
}

function formatShiftDuration(startIso: string | null): string {
  if (!startIso) return '--:--';
  const ms = Date.now() - new Date(startIso).getTime();
  if (ms < 0) return '0:00';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m`;
}

export default function ShiftEndModal({ visible, onClose, onReturnToYard, onAlreadyAtYard, shiftStartTime, busy = false, error, idleAdvice, onOpenIdleAdvisor }: ShiftEndModalProps) {
  const shiftDuration = formatShiftDuration(shiftStartTime);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.overlay}>
        <ScrollView style={s.card} contentContainerStyle={s.cardContent}>
          <MaterialCommunityIcons name="truck" size={36} color={colors.status.warning} style={s.headerIcon} />
          <Text style={s.title}>End shift</Text>
          <Text style={s.subtitle}>Heading back, or already at the yard/shop? Your shift stays open until you finish the post-trip and sign off.</Text>

          {/* Shift Summary */}
          <View style={s.summaryRow}>
            <View style={s.summaryItem}>
              <Text style={s.summaryLabel}>SHIFT TIME</Text>
              <Text style={s.summaryValue}>{shiftDuration}</Text>
            </View>
          </View>

          <View style={s.adviceCard}>
            <Text style={s.adviceTitle}>PARKED TRUCK · IDLE ADVICE</Text>
            <Text style={s.adviceResult}>{idleAdvice ? idleAdvice.recommendation === 'shutdown' ? 'Shut down' : idleAdvice.recommendation === 'consider-alternative' ? 'Consider approved alternative' : 'Insufficient data' : 'Insufficient data'}</Text>
            <Text style={s.adviceText}>{idleAdvice?.reason || 'Set this truck’s next run and check its weather and engine profile in Idle Advisor.'}</Text>
            <Text style={s.adviceMeta}>Forecast low: {idleAdvice?.lowF == null ? 'Unavailable' : `${idleAdvice.lowF} °F`} · Parked: {idleAdvice ? `${idleAdvice.parkedHours.toFixed(1)} hr` : 'Unknown'}</Text>
            {onOpenIdleAdvisor && <Pressable accessibilityRole="button" onPress={onOpenIdleAdvisor} style={s.adviceLink}><Text style={s.adviceLinkText}>Open Idle Advisor for details</Text></Pressable>}
          </View>

          {/* Buttons */}
          {error ? <Text accessibilityRole="alert" style={{ color: '#fca5a5', marginBottom: 12 }}>{error}</Text> : null}
          <View style={s.buttons}>
            <Pressable disabled={busy} onPress={() => { onReturnToYard(); }} style={[s.btn, s.btnReturn, busy && { opacity: 0.6 }]}>
              <MaterialCommunityIcons name="truck-fast" size={20} color="#000" />
              <Text style={s.btnReturnText}>{busy ? 'Please wait…' : 'Return to Yard'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onAlreadyAtYard} style={[s.btn, { borderWidth: 1, borderColor: colors.status.warning }, busy && { opacity: 0.6 }]}>
              <MaterialCommunityIcons name="warehouse" size={20} color={colors.status.warning} />
              <Text style={[s.btnReturnText, { color: colors.status.warning }]}>Already at yard/shop</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={onClose} style={[s.btn, s.btnCancel]}>
              <Text style={s.btnCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  card: {
    backgroundColor: colors.bg.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
  },
  cardContent: { padding: 24 },
  adviceCard: { backgroundColor: 'rgba(255,255,255,0.05)', borderColor: colors.border.subtle, borderWidth: 1, borderRadius: radius.md, padding: 12, marginBottom: 16, gap: 5 },
  adviceTitle: { color: colors.text.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  adviceResult: { color: '#fbbf24', fontSize: 17, fontWeight: '700' },
  adviceText: { color: '#fff', fontSize: 13, lineHeight: 18 },
  adviceMeta: { color: colors.text.muted, fontSize: 12 },
  adviceLink: { alignSelf: 'flex-start', paddingVertical: 8 },
  adviceLinkText: { color: colors.brand.accent, fontSize: 13, fontWeight: '700' },
  headerIcon: {
    alignSelf: 'center',
    marginBottom: 8,
  },
  title: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
  subtitle: {
    color: colors.text.muted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 16,
  },
  summaryRow: {
    marginBottom: 16,
  },
  summaryItem: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: radius.md,
    padding: 12,
    alignItems: 'center',
  },
  summaryLabel: {
    color: colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  summaryValue: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 4,
  },
  buttons: {
    gap: 8,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radius.md,
  },
  btnReturn: {
    backgroundColor: colors.status.warning,
  },
  btnReturnText: {
    color: '#000',
    fontSize: 16,
    fontWeight: '700',
  },
  btnCancel: {
    backgroundColor: 'transparent',
  },
  btnCancelText: {
    color: colors.text.muted,
    fontSize: 14,
    fontWeight: '500',
  },
});
