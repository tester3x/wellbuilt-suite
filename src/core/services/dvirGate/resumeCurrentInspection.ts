import { getCurrentShiftId } from '@/core/services/shiftTracking';
import { resumeShiftInspection } from '@/core/services/dvirGate/resumeShiftInspection';
import { createSuiteDvirGate, makeDvirSsoGetter } from '@/core/services/dvirGate';

export async function resumeCurrentInspection(
  user: NonNullable<Parameters<typeof makeDvirSsoGetter>[0]>, shiftActive: boolean,
  requestedShift?: string, phase?: string,
) {
  const gate = createSuiteDvirGate({ getSso: makeDvirSsoGetter(user), isShiftActive: () => shiftActive });
  return resumeShiftInspection({active:shiftActive,requestedShift:requestedShift,phase:phase}, {
    currentShift:getCurrentShiftId,
    complete:(id,phase)=>phase==='post_trip'?gate.isPostTripComplete(id):gate.isPreTripComplete(id),
    launch:(id,phase)=>gate.launchPhase(phase,id),
    canFinishCompletedArrival:async id=>{
      const { getResumeArrivalView } = await import('@/core/services/dvirGate/arrivalCoordinator');
      const view = await getResumeArrivalView(gate, { shiftActive });
      return view.show === 'final_modal' && view.record.shiftId === id && view.preTripUnconfirmed === true;
    },
  });
}
