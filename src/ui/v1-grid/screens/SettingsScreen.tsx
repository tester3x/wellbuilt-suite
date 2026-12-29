// src/ui/v1-grid/screens/SettingsScreen.tsx
// Full driver settings: profile (Firebase-synced) + vehicle (local/Firebase) + app prefs.
// Same profile path as WB T: drivers/approved/{hash}/profile/

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { shiftVehicle } from "@/core/services/driverSettings";
import { AppState, View, Text, StyleSheet, ScrollView, Pressable, TextInput, Alert, ActivityIndicator, KeyboardAvoidingView, Platform, Image, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SignatureModal from '@/core/components/SignatureModal';
import { useTranslation } from 'react-i18next';
import { colors, spacing, radius, typography } from '@/core/theme';
import { useAuth } from '@/core/context/AuthContext';
import { useLanguage } from '@/core/localization';
import { useSkin } from '@/core/context/SkinContext';
import {
  loadDriverProfile,
  saveDriverProfile,
  loadVehicleInfo,
  saveVehicleInfo,
  type DriverProfile,
  type VehicleInfo,
} from '@/core/services/driverProfile';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { currentLanguage, setLanguage, supportedLanguages } = useLanguage();
  const { skinId, setSkin, availableSkins } = useSkin();

  // Profile state
  const [profile, setProfile] = useState<DriverProfile | null>(null);
  const [vehicle, setVehicle] = useState<VehicleInfo>({ truckNumber: '', trailerNumber: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Editable fields
  const [legalName, setLegalName] = useState('');
  const [phone, setPhone] = useState('');
  const [cdl, setCdl] = useState('');
  const [truckNumber, setTruckNumber] = useState('');
  const [trailerNumber, setTrailerNumber] = useState('');
  const [signatureBase64, setSignatureBase64] = useState<string | null>(null);
  const [showSignatureModal, setShowSignatureModal] = useState(false);
  const phoneRef = useRef<TextInput>(null);
  const cdlRef = useRef<TextInput>(null);
  const truckRef = useRef<TextInput>(null);
  const trailerRef = useRef<TextInput>(null);

  // Dirty tracking
  const [profileDirty, setProfileDirty] = useState(false);
  const [vehicleDirty, setVehicleDirty] = useState(false);

  const hash = user?.passcodeHash || '';

  const [shift,setShift]=useState<VehicleInfo|null>(null);
  const busy=useRef(false);
  busy.current=profileDirty || vehicleDirty || saving;
  // Read again on foreground without replacing unsaved edits.
  useEffect(() => {
    if (!hash) return;
    let cancelled = false;

    let generation=0;
    const refresh=async () => {
      const request=++generation;
      const current=await shiftVehicle();
      if(cancelled || request!==generation)return;
      setShift(current);
      if(busy.current)return;
      const [p, v] = await Promise.all([
        loadDriverProfile(hash),
        loadVehicleInfo(hash, true),
      ]);

      if (cancelled || request!==generation || busy.current) return;

      if (p) {
        setProfile(p);
        setLegalName(p.legalName || p.displayName || '');
        setPhone(p.phone || '');
        setCdl(p.cdl || '');
        if (p.signature) setSignatureBase64(p.signature);
      } else {
        // No profile yet — use auth legalName or fall back to displayName
        setLegalName(user?.legalName || user?.displayName || '');
      }

      setVehicle(v);
      setTruckNumber(v.truckNumber);
      setTrailerNumber(v.trailerNumber);
      setLoading(false);
    };
    void refresh();
    const sub=AppState.addEventListener('change',s=>{if(s==='active')void refresh();});
    return () => { cancelled = true; sub.remove(); };
  }, [hash]);

  // Track dirty state
  useEffect(() => {
    if (!profile && !loading) {
      // New profile — always dirty if anything entered
      setProfileDirty(legalName.length > 0);
    } else if (profile) {
      setProfileDirty(
        legalName !== (profile.legalName || profile.displayName || '') ||
        phone !== (profile.phone || '') ||
        cdl !== (profile.cdl || '')
      );
    }
  }, [legalName, phone, cdl, profile, loading]);

  useEffect(() => {
    setVehicleDirty(
      truckNumber !== vehicle.truckNumber ||
      trailerNumber !== vehicle.trailerNumber
    );
  }, [truckNumber, trailerNumber, vehicle]);

  const isDirty = profileDirty || vehicleDirty;

  const handleSave = useCallback(async () => {
    if (!hash || saving) return;
    setSaving(true);

    try {
      const promises: Promise<any>[] = [];

      if (profileDirty) {
        promises.push(
          saveDriverProfile(hash, {
            ...(legalName!==(profile?.legalName||profile?.displayName||'')?{legalName:legalName.trim()}:{}),
            ...(phone!==(profile?.phone||'')?{phone:phone.trim()}:{}),
            ...(cdl!==(profile?.cdl||'')?{cdl:cdl.trim()}:{}),
          })
        );
      }

      if (vehicleDirty) {
        promises.push(
          saveVehicleInfo(hash, {
            ...(truckNumber !== vehicle.truckNumber ? {truckNumber:truckNumber.trim()} : {}),
            ...(trailerNumber !== vehicle.trailerNumber ? {trailerNumber:trailerNumber.trim()} : {}),
          })
        );
      }

      await Promise.all(promises);

      // Update local state to match saved values
      setProfile(prev => prev ? {
        ...prev,
        legalName: legalName.trim(),
        phone: phone.trim() || undefined,
        cdl: cdl.trim() || undefined,
      } : null);
      setVehicle({ truckNumber: truckNumber.trim(), trailerNumber: trailerNumber.trim() });
      setProfileDirty(false);
      setVehicleDirty(false);
    } catch (err) {
      Alert.alert(t('settingsExtra.saveFailed'), t('settingsExtra.saveError'));
    } finally {
      setSaving(false);
    }
  }, [hash, profile, saving, profileDirty, vehicleDirty, legalName, phone, cdl, truckNumber, trailerNumber]);

  const handleLanguageChange = useCallback((lang: string) => {
    setLanguage(lang);
    // Also save to Firebase profile
    if (hash) {
      saveDriverProfile(hash, { language: lang as 'en' | 'es' }).catch(() => {});
    }
  }, [hash, setLanguage]);

  const formatPhone = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 10);
    if (digits.length <= 3) return digits.length ? `(${digits}` : '';
    if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  };

  if (loading) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backButton}>
            <MaterialCommunityIcons name="chevron-left" size={24} color={colors.text.primary} />
          </Pressable>
          <Text style={styles.headerTitle}>{t('settings.title')}</Text>
          <View style={styles.backButton} />
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.brand.primary} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <MaterialCommunityIcons name="chevron-left" size={24} color={colors.text.primary} />
        </Pressable>
        <Text style={styles.headerTitle}>{t('settings.title')}</Text>
        {isDirty ? (
          <Pressable onPress={handleSave} disabled={saving} style={styles.saveButton}>
            {saving ? (
              <ActivityIndicator size="small" color={colors.brand.primary} />
            ) : (
              <Text style={styles.saveText}>{t('common.save')}</Text>
            )}
          </Pressable>
        ) : (
          <View style={styles.backButton} />
        )}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* ── Driver Profile (Firebase-synced) ── */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionLabel}>Driver Profile</Text>
          <View style={styles.syncBadge}>
            <MaterialCommunityIcons name="cloud-check" size={12} color="#34D399" />
            <Text style={styles.syncText}>Synced</Text>
          </View>
        </View>
        <Text style={styles.sectionSubtitle}>Follows you across all WellBuilt apps</Text>

        <View style={styles.fieldGroup}>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Login Name</Text>
            <View style={[styles.fieldInput, styles.fieldReadOnly]}>
              <Text style={styles.readOnlyText}>{user?.displayName || ''}</Text>
              <MaterialCommunityIcons name="lock" size={14} color={colors.text.muted} />
            </View>
          </View>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Full Name</Text>
            <TextInput
              style={styles.fieldInput}
              value={legalName}
              onChangeText={setLegalName}
              placeholder={t('settingsExtra.legalNamePlaceholder')}
              placeholderTextColor={colors.text.muted}
              autoCapitalize="words"
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => phoneRef.current?.focus()}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Phone</Text>
            <TextInput
              ref={phoneRef}
              style={styles.fieldInput}
              value={phone}
              onChangeText={(text) => setPhone(formatPhone(text))}
              placeholder={t('settingsExtra.phonePlaceholder')}
              placeholderTextColor={colors.text.muted}
              keyboardType="phone-pad"
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => cdlRef.current?.focus()}
            />
          </View>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>CDL #</Text>
            <TextInput
              ref={cdlRef}
              style={styles.fieldInput}
              value={cdl}
              onChangeText={setCdl}
              placeholder={t('settingsExtra.cdlPlaceholder')}
              placeholderTextColor={colors.text.muted}
              autoCapitalize="characters"
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => truckRef.current?.focus()}
            />
          </View>
          {user?.companyName ? (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Company</Text>
              <View style={[styles.fieldInput, styles.fieldReadOnly]}>
                <Text style={styles.readOnlyText}>{user.companyName}</Text>
                <MaterialCommunityIcons name="lock" size={14} color={colors.text.muted} />
              </View>
            </View>
          ) : null}
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Signature</Text>
            {signatureBase64 ? (
              <TouchableOpacity onPress={() => setShowSignatureModal(true)} activeOpacity={0.8}>
                <View style={styles.signaturePreview}>
                  <Image
                    source={{ uri: `data:image/png;base64,${signatureBase64}` }}
                    style={{ height: 60, width: '100%', borderRadius: 4 }}
                    resizeMode="contain"
                  />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingHorizontal: 4 }}>
                  <Text style={{ color: colors.text.muted, fontSize: 12 }}>{legalName || user?.displayName || ''}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <MaterialCommunityIcons name="pencil-outline" size={12} color={colors.brand.accent} />
                    <Text style={{ color: colors.brand.accent, fontSize: 12 }}>Re-sign</Text>
                  </View>
                </View>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity onPress={() => setShowSignatureModal(true)} activeOpacity={0.7}>
                <View style={[styles.signaturePreview, { justifyContent: 'center', alignItems: 'center', height: 60 }]}>
                  <MaterialCommunityIcons name="pencil-outline" size={18} color={colors.brand.accent} />
                  <Text style={{ color: colors.brand.accent, fontSize: 13, marginLeft: 6 }}>Tap to sign</Text>
                </View>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ── Vehicle & Equipment ── */}
        <View style={[styles.sectionHeaderRow, { marginTop: spacing.xl }]}>
          <Text style={styles.sectionLabel}>Vehicle & Equipment</Text>
          <View style={styles.deviceBadge}>
            <MaterialCommunityIcons name="cloud-check-outline" size={12} color="#60A5FA" />
            <Text style={styles.deviceText}>{t('settingsExtra.sharedDefaults')}</Text>
          </View>
        </View>
        <Text style={styles.sectionSubtitle}>{t('settingsExtra.vehicleSubtitle')}</Text>
        {shift && <Text style={styles.sectionSubtitle}>{t('settingsExtra.thisShift')} · Truck {shift.truckNumber||'—'} · Trailer {shift.trailerNumber||'—'}</Text>}

        <View style={styles.fieldGroup}>
          <View style={styles.fieldRow}>
            <View style={[styles.field, { flex: 1 }]}>
              <Text style={styles.fieldLabel}>Truck #</Text>
              <TextInput
                ref={truckRef}
                style={styles.fieldInput}
                value={truckNumber}
                onChangeText={setTruckNumber}
                placeholder={t('settingsExtra.truckNumberPlaceholder')}
                placeholderTextColor={colors.text.muted}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => trailerRef.current?.focus()}
              />
            </View>
            <View style={[styles.field, { flex: 1 }]}>
              <Text style={styles.fieldLabel}>Trailer #</Text>
              <TextInput
                ref={trailerRef}
                style={styles.fieldInput}
                value={trailerNumber}
                onChangeText={setTrailerNumber}
                placeholder={t('settingsExtra.trailerNumberPlaceholder')}
                placeholderTextColor={colors.text.muted}
                returnKeyType="done"
              />
            </View>
          </View>
        </View>

        {/* ── Language ── */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{t('settings.language')}</Text>
          <Text style={styles.sectionSubtitle}>{t('settings.languageSubtitle')}</Text>
          <View style={styles.optionGroup}>
            {supportedLanguages.map(lang => (
              <Pressable
                key={lang}
                onPress={() => handleLanguageChange(lang)}
                style={[styles.optionRow, currentLanguage === lang && styles.optionRowActive]}
              >
                <Text style={[styles.optionText, currentLanguage === lang && styles.optionTextActive]}>
                  {t(`settings.languages.${lang}`)}
                </Text>
                {currentLanguage === lang && (
                  <MaterialCommunityIcons name="check-circle" size={20} color={colors.brand.primary} />
                )}
              </Pressable>
            ))}
          </View>
        </View>

        {/* ── App Theme ── */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>{t('settings.skin')}</Text>
          <Text style={styles.sectionSubtitle}>{t('settings.skinSubtitle')}</Text>
          <View style={styles.optionGroup}>
            {availableSkins.map(skin => (
              <Pressable
                key={skin.id}
                onPress={() => setSkin(skin.id)}
                style={[styles.optionRow, skinId === skin.id && styles.optionRowActive]}
              >
                <View>
                  <Text style={[styles.optionText, skinId === skin.id && styles.optionTextActive]}>
                    {skin.name}
                  </Text>
                  <Text style={styles.optionDescription}>{skin.description}</Text>
                </View>
                {skinId === skin.id && (
                  <MaterialCommunityIcons name="check-circle" size={20} color={colors.brand.primary} />
                )}
              </Pressable>
            ))}
          </View>
        </View>

        {/* Log Out moved to the home screen (single source of truth for the
            logout cascade — see AuthContext.logout). Settings is profile +
            preferences only now. */}
      </ScrollView>
      </KeyboardAvoidingView>

      <SignatureModal
        visible={showSignatureModal}
        onClose={() => setShowSignatureModal(false)}
        onSave={async (base64) => {
          setSignatureBase64(base64);
          // Save to Firebase profile immediately
          if (hash) {
            try {
              await saveDriverProfile(hash, { signature: base64 });
              setProfile(prev => prev ? { ...prev, signature: base64 } : null);
            } catch {}
          }
        }}
        accent={colors.brand.accent}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg.primary },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.border.subtle,
  },
  backButton: { width: 40, height: 40, borderRadius: radius.full, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { ...typography.body, fontWeight: '600', color: colors.text.primary },
  saveButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.sm },
  saveText: { ...typography.body, fontWeight: '700', color: colors.brand.primary },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scroll: { flex: 1 },
  scrollContent: { padding: spacing.lg },

  // Section headers
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionLabel: { ...typography.h3, color: colors.text.primary, marginBottom: 2 },
  sectionSubtitle: { ...typography.caption, color: colors.text.muted, marginBottom: spacing.md },
  section: { marginTop: spacing.xl },

  // Sync / device badges
  syncBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#34D39915', paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm },
  syncText: { fontSize: 10, color: '#34D399', fontWeight: '600' },
  deviceBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#60A5FA15', paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm },
  deviceText: { fontSize: 10, color: '#60A5FA', fontWeight: '600' },

  // Fields
  fieldGroup: { gap: spacing.sm + 2 },
  field: { marginBottom: 2 },
  fieldLabel: { ...typography.caption, color: colors.text.muted, marginBottom: 4, fontSize: 11, fontWeight: '600' },
  fieldInput: {
    backgroundColor: colors.bg.card, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border.subtle,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2,
    ...typography.body, color: colors.text.primary,
  },
  fieldReadOnly: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: `${colors.bg.card}80`,
  },
  readOnlyText: { ...typography.body, color: colors.text.muted },
  fieldRow: { flexDirection: 'row', gap: spacing.sm },

  // Signature
  signaturePreview: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    backgroundColor: colors.bg.card, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border.subtle,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2,
  },
  signatureOnFile: { ...typography.body, color: colors.text.muted, flex: 1 },

  // Options (language / skin)
  optionGroup: { gap: spacing.sm },
  optionRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.bg.card, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border.subtle, padding: spacing.md,
  },
  optionRowActive: { borderColor: colors.border.active, backgroundColor: `${colors.brand.primary}08` },
  optionText: { ...typography.body, color: colors.text.primary },
  optionTextActive: { color: colors.brand.primary, fontWeight: '600' },
  optionDescription: { ...typography.caption, color: colors.text.muted, marginTop: 2 },
});
