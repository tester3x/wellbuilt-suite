/**
 * SUITE_ETC_FIELD_TEST=1 selects the ETC field-test target.
 * extra.suiteEtc.dispatchEnabled stays false in this artifact.
 */
const appJson = require('./app.json');
const { etcTargetForEnv, suiteEtcExtra } = require('./modules/suite-etc-hos/etcTarget');
const { withAndroidManifest } = require('expo/config-plugins');

const expo = appJson.expo;
const target = etcTargetForEnv(process.env);
const rolloverAudit = process.env.EXPO_PUBLIC_WB_ROLLOVER_AUDIT === '1';

module.exports = {
  expo: {
    ...expo,
    ...(rolloverAudit ? {
      name: 'WB Suite Rollover Audit',
      scheme: 'wb-audit-suite',
      android: {...expo.android, package: 'com.wellbuilt.suite.rollover', versionCode: 124, allowBackup: false},
      updates: {...expo.updates, enabled: false},
      plugins: [
        ...(expo.plugins || []),
        config => withAndroidManifest(config, result => {
          const application = result.modResults.manifest.application[0];
          application.$['android:usesCleartextTraffic'] = 'true';
          application.$['android:allowBackup'] = 'false';
          return result;
        }),
      ],
    } : {}),
    extra: {
      ...expo.extra,
      suiteEtc: suiteEtcExtra(target),
    },
  },
};
