import { useState } from 'react';
import type { Plan } from './PrivateConfirmation';
import type { ResourceProps } from './useWorkdayResource';
import { activityChoiceLabel } from './activityChoiceLabel';
import { referenceDestination, useFrozenRouteReferences } from './PrivateRouteReference';
import { privateNow } from './privateClock';
import { readDrivingTrip, selectDrivingTrip } from './drivingResume';
import { PrivateDrivingAnchor } from './PrivateDrivingAnchor';
import type { PositionAnchorContinuity, SavedStopAnchor } from './positionAnchorClient';

export function PrivateTourCorrection({plan, request, mutation, expired, available, continuity, guard, saved, selected, preparing = false}: {
  plan: Plan; request: ResourceProps['request']; mutation: ResourceProps['mutation']; expired: () => void;
  available: boolean; continuity: PositionAnchorContinuity; guard: (value: boolean) => void;
  saved: (anchor: SavedStopAnchor) => void;
  selected?: () => void;
  preparing?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [trip, setTrip] = useState('');
  const [selectedAt, setSelectedAt] = useState(0);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const options = useFrozenRouteReferences({workdayId:plan.id, serviceDate:plan.draft.service_date,
    expiresAt:plan.expires_at, available:open && available, request, expired});
  const trips = plan.draft.activities.filter(activity => (plan.classifications[activity.id] ?? activity.type) === 'trip');
  const references = new Map(options.references.map(reference => [reference.activity_id, reference]));
  const active = trips.filter(activity => Date.parse(activity.start ?? '') <= selectedAt && selectedAt < Date.parse(activity.end ?? ''));
  const activityId = trips.some(activity => activity.id === trip) ? trip : active.length === 1 ? active[0].id : '';
  const route = references.get(activityId);
  const lock = useState(() => (value:boolean) => { setPending(value); guard(value); })[0];
  async function select() {
    if (pending || !available || !activityId || route?.status !== 'compatible') return;
    lock(true);
    setFailed(false);
    try {
      const current = readDrivingTrip(await request('/workdays/' + plan.id + '/driving-trip'), plan.id);
      await selectDrivingTrip(plan.id, activityId, current?.selection_revision ?? 0, mutation);
      selected?.();
    } catch { setFailed(true); }
    finally { lock(false); }
  }
  if (!available && !open) return null;
  return <details className="day-tour-correction" open={open} onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open) setSelectedAt(privateNow());
  }}>
    <summary onClick={event => { if (pending || !available) event.preventDefault(); }}>{preparing ? 'Korriger tur og stopp' : 'Velg aktuell tur'}</summary>
    {open && (options.loaded && trips.length ? <>
      <label>Passasjertur<select aria-label="Passasjertur" value={activityId} disabled={pending || !available}
        onChange={event => setTrip(event.target.value)}>
        <option value="">Velg tur</option>
        {trips.map(activity => {
          const reference = references.get(activity.id);
          return <option key={activity.id} value={activity.id}>{activityChoiceLabel(activity, 'trip')}
            {reference && referenceDestination(reference) ? ' · ' + referenceDestination(reference) : ''}</option>;
        })}
      </select></label>
      {activityId && (route?.status === 'compatible'
        ? preparing ? <PrivateDrivingAnchor key={activityId} authority={{workdayId:plan.id, activityId, expiresAt:plan.expires_at, request, mutation}}
          continuity={continuity} lock={lock} disabled={!available} saved={saved} />
          : <><button type="button" disabled={pending || !available} onClick={() => void select()}>Åpne valgt tur</button>
            {failed && <p role="status">Turen kunne ikke åpnes. Prøv igjen.</p>}</>
        : <p role="status">Turen mangler en kompatibel rutereferanse. Velg en tur med bekreftede holdeplasser.</p>)}
    </> : <p>{options.failed ? 'Avgangene kunne ikke hentes.' : options.loaded ? 'Planen har ingen passasjerturer med bekreftet rute.' : 'Henter avgangene …'}</p>)}
  </details>;
}
