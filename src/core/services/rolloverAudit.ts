import type { FirebaseOptions } from 'firebase/app';

const enabled = process.env.EXPO_PUBLIC_WB_ROLLOVER_AUDIT === '1';
const packageId = 'com.wellbuilt.suite.rollover';
const projectId = 'demo-wb-audit-s24';
const host = '127.0.0.1';

if (enabled) {
  const constants = require('expo-constants').default;
  if (constants.expoConfig?.android?.package !== packageId) {
    throw new Error('The rollover audit requires its separate Android package.');
  }
}

export const rolloverAudit = enabled ? {
  host,
  projectId,
  authUrl: 'http://127.0.0.1:9299',
  firebaseOptions: {
    projectId,
    apiKey: 'synthetic-emulator-key',
    appId: '1:1234567890:android:1234567890abcdef',
    databaseURL: 'http://127.0.0.1:9190/?ns=demo-wb-audit-s24-default-rtdb',
  } satisfies FirebaseOptions,
} : null;

if (rolloverAudit) {
  const originalFetch = globalThis.fetch.bind(globalThis);
  const isLocal = (url: string) => /^http:\/\/127\.0\.0\.1:(?:5001|8183|9190|9299)(?:\/|$)/.test(url);
  globalThis.fetch = (input, options) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isLocal(url)) return Promise.reject(new Error('Rollover audit network is local only'));
    return originalFetch(input, {...options, redirect: 'error'});
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(this: XMLHttpRequest, method: string, url: string | URL, ...args: unknown[]) {
    if (!isLocal(String(url))) throw new Error('Rollover audit network is local only');
    return Reflect.apply(originalOpen, this, [method, url, ...args]);
  } as typeof originalOpen;
}

export function auditRestUrl(input: string): string {
  if (!rolloverAudit) return input;
  const source = new URL(input);
  if (source.protocol !== 'https:' || source.port || source.username || source.password || source.hash) {
    throw new Error('Unsupported audit URL');
  }
  const path = decodeURIComponent(source.pathname);
  if (/(?:wb[_-]?mobile|wbm|packet|relay|well[_-]?level)/i.test(path)) {
    throw new Error('WB-Mobile delivery is disabled in the rollover audit');
  }
  let destination: string;
  if (source.hostname === 'us-central1-wellbuilt-sync.cloudfunctions.net' && /^\/[A-Za-z][A-Za-z0-9_]*$/.test(path)) {
    destination = `http://127.0.0.1:5001/${projectId}/us-central1${path}`;
  } else if (source.hostname === 'firestore.googleapis.com' && /^\/v1\/projects\/(?:wellbuilt-sync|demo-wb-audit-s24)\//.test(path)) {
    destination = 'http://127.0.0.1:8183' + source.pathname.replace('/projects/wellbuilt-sync/', `/projects/${projectId}/`);
  } else if (source.hostname === 'wellbuilt-sync-default-rtdb.firebaseio.com' && path.endsWith('.json')) {
    destination = 'http://127.0.0.1:9190' + source.pathname;
  } else {
    throw new Error('Non-emulator access is disabled in the rollover audit');
  }
  source.searchParams.delete('key');
  source.searchParams.delete('ns');
  source.searchParams.delete('auth');
  if (source.hostname === 'wellbuilt-sync-default-rtdb.firebaseio.com') {
    source.searchParams.set('ns', projectId + '-default-rtdb');
  }
  const query = source.searchParams.toString();
  return query ? destination + '?' + query : destination;
}

export function auditFetch(input: string, options?: RequestInit): Promise<Response> {
  if (!rolloverAudit) return fetch(input, options);
  return fetch(auditRestUrl(input), {
    ...options,
    body: typeof options?.body === 'string'
      ? options.body.replaceAll('projects/wellbuilt-sync/', `projects/${projectId}/`)
      : options?.body,
    redirect: 'error',
  });
}
