export type WorkMode = 'independent' | 'prompt' | 'linked';
export type HosClock = 'running' | 'off' | 'unknown';

export function workMode(raw: unknown): WorkMode {
  return raw === 'independent' || raw === 'linked' ? raw : 'prompt';
}

export function readClock(raw: unknown, period: string): {hos: HosClock; requested: boolean} {
  const value = raw as Record<string, unknown> | null;
  if (value?.suiteShiftId !== period || (value.hos !== 'running' && value.hos !== 'off'))
    return {hos:'unknown', requested:false};
  return {hos:value.hos, requested: !!period && value.hos === 'off' && value.requested === true};
}

export function mayShowEnd(requested: boolean, period: string, current: {
  state:string; periodId?:string; offline?:boolean;
}) {
  return requested && !!period && current.state === 'open' && !current.offline && current.periodId === period;
}
