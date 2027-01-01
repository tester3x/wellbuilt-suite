export interface IdleAdvisorReturn {
  recommendation: 'shutdown' | 'consider-alternative' | 'insufficient';
  reason: string;
  lowF: number | null;
  parkedHours: number;
  nextRunAt: string;
  calculatedAt: string;
}

/** Advisory data only. Never use this link to change shift or vehicle state. */
export function parseIdleAdvisorReturn(url: string, now = Date.now()): IdleAdvisorReturn | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'wellbuilt-suite:' || parsed.hostname !== 'idle-advice') return null;
  const q = parsed.searchParams;
  const recommendation = q.get('rec');
  const reason = q.get('reason') || '';
  const lowRaw = q.get('low');
  const lowF = lowRaw === null || lowRaw === '' ? null : Number(lowRaw);
  const parkedHours = Number(q.get('hours'));
  const nextRunAt = q.get('next') || '';
  const calculatedAt = q.get('at') || '';
  const atMs = Date.parse(calculatedAt);
  const nextMs = Date.parse(nextRunAt);
  if (!['shutdown','consider-alternative','insufficient'].includes(recommendation || '') ||
      !reason || reason.length > 600 || (lowF !== null && (!Number.isFinite(lowF) || lowF < -150 || lowF > 150)) ||
      !Number.isFinite(parkedHours) || parkedHours <= 0 || parkedHours > 72 ||
      !Number.isFinite(atMs) || now - atMs > 30 * 60_000 || atMs > now + 5 * 60_000 ||
      !Number.isFinite(nextMs) || nextMs <= now || nextMs - now > 72 * 3600000) return null;
  return { recommendation: recommendation as IdleAdvisorReturn['recommendation'], reason, lowF, parkedHours, nextRunAt, calculatedAt };
}
