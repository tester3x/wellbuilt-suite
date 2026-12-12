'use strict';

// Uses the same owner-scoped, immutable peer journal as prepared JSA evidence.
exports.createPreparedJsaPeriod = function ({ read, rows, write, check, hash, now }) {
 const shiftKey = async (o, shiftId) => shiftId + '_' + (await hash([o.uid, o.grantId])).slice(0, 32);
 async function remember(kind, o, shiftId) {
  if (!/^\d{4}-\d{2}-\d{2}_\d{6}$/.test(shiftId || '')) return;
  const key = kind + '/' + await shiftKey(o, shiftId);
  if (await read(key, o)) return;
  try {
   await write(key, { shiftId, accountGrantId: o.grantId, at: now() }, o);
  } catch (error) {
   const saved = await read(key, o);
   if (saved?.shiftId !== shiftId || saved.accountGrantId !== o.grantId) throw error;
  }
 }
 async function confirmedShift(o) {
  const starts = (await rows('shift-start', o)).filter(r => r.accountGrantId === o.grantId);
  const latest = starts.sort((a, b) => b.at - a.at || b.shiftId.localeCompare(a.shiftId))[0];
  if (!latest) return null;
  const ended = await read('shift-end/' + await shiftKey(o, latest.shiftId), o);
  return { id: latest.shiftId, endedAt: ended?.at, open: !ended };
 }
 async function offShiftStatus(o) {
  const [grants, events, requests, shift] = await Promise.all([
   rows('bundle', o), rows('event', o), rows('request', o), confirmedShift(o),
  ]);
  const periods = new Map();
  for (const grant of grants) {
   const id = grant.binding?.jsaPeriodId;
   if (grant.shiftId !== null || !/^[a-f0-9]{48}$/.test(id || '')) continue;
   const period = periods.get(id) || { id, grants: [] };
   period.grants.push(grant);
   periods.set(id, period);
  }
  const result = [];
  for (const { id, grants: periodGrants } of periods.values()) {
   const grantIds = new Set(periodGrants.map(g => g.id));
   const evidence = events.filter(e => grantIds.has(e.grantId) && e.kind !== 'off');
   const signed = evidence.some(e => e.kind === 'read' && !!e.snapshot?.signature?.data);
   const current = periodGrants.filter(g => g.accountGrantId === o.grantId
    && (g.offShiftPeriodEndsAtMs || g.expiresAtMs) > now()
    && (!shift || !shift.open && g.issuedAtMs > shift.endedAt));
   if (!evidence.length && !requests.some(r => grantIds.has(r.grantId))) continue;
   const marker = await read('ended/' + id, o);
   const pending = (await Promise.all(evidence.map(e => read('receipt/' + e.id, o)))).some(r => !r);
   result.push({ id, open: current.length > 0 && !marker, signed, pending,
    endedOnPhone: marker?.reason === 'driver_ended_off_shift_locally',
    startedAt: Math.min(...periodGrants.map(g => g.offShiftPeriod?.startedAtMs ?? g.issuedAtMs)) });
  }
  await check(o);
  return { shiftOpen: shift?.open === true, periods: result.sort((a, b) => b.startedAt - a.startedAt) };
 }
 async function endLocal(o, id) {
  const { shiftOpen, periods } = await offShiftStatus(o);
  const period = periods.find(p => p.id === id);
  if (period?.endedOnPhone) return;
  if (shiftOpen || !period?.open) throw Error('This offline JSA is no longer open. Refresh JSA status.');
  await write('ended/' + id, { shiftId: null, at: now(), reason: 'driver_ended_off_shift_locally' }, o);
  if (!(await read('ended/' + id, o))) throw Error('The offline JSA close could not be saved.');
 }
 return { confirmedShift, offShiftStatus, endLocal,
  confirmStart: (o, id) => remember('shift-start', o, id),
  confirmEnd: (o, id) => remember('shift-end', o, id) };
};
