import { useEffect, useRef, useState } from 'react';
import { useWorkdayResource, type ResourceProps } from './useWorkdayResource';
import type { Plan } from './PrivateConfirmation';
import { activityChoiceLabel } from './activityChoiceLabel';

type Selection = { workday_id: string; activity_id: string | null; revision: number; expires_at: string };

export function useActivityChoice(props: ResourceProps, plan: Plan, terminal: boolean, locked: boolean) {
  const { activities } = plan.draft;
  const r = useWorkdayResource<Selection>(props, 'selection',
    v => Object.keys(v).sort().join() === 'activity_id,expires_at,revision,workday_id'
      && (v.revision === 0 ? v.activity_id === null : activities.some(a => a.id === v.activity_id)),
    (value, op) => value.revision === op.expected_revision + 1 && value.activity_id === op.activity_id);
  // A second click can change the preview before the first receipt arrives.
  // Serialize writes and never replay an intent over another session's revision.
  const [queued, queue] = useState<string>();
  const [consulted, consult] = useState<string>();
  const status = useRef<HTMLParagraphElement>(null);
  const disabled = props.suspended || !r.saved || !r.available || !!r.comparison || r.rejected || !!r.pending && !r.busy || locked && !r.pending;
  const viewedActivityId = consulted ?? (r.busy ? queued ?? r.proposal?.activity_id : undefined) ?? r.saved?.activity_id;
  function choose(id: string) {
    if (!id || disabled || id === viewedActivityId) return;
    if (terminal) consult(id);
    else if (r.busy) queue(id);
    else void r.send(id);
  }
  useEffect(() => {
    if (!queued || r.busy) return;
    if (r.comparison || r.rejected || terminal) { queue(undefined); return; }
    if (disabled || r.pending) return;
    queue(undefined);
    if (queued !== r.saved?.activity_id) void r.send(queued);
  }, [queued, r.busy, r.pending, r.comparison, r.rejected, r.saved, disabled, terminal]);
  const label = (id: string) => activityChoiceLabel(activities.find(a => a.id === id), plan.classifications[id]);
  const actions = <div>
    <p ref={status} tabIndex={-1} role="status" aria-label="Aktivitetsvalgstatus">{r.message}</p>
    {(!r.proposal || !r.available || r.rejected) && !r.comparison && <button disabled={r.busy || props.suspended} onClick={() => void r.load()}>Kontroller plantilgang og aktivitetsvalg</button>}
    {!r.available && <p>Lagret aktivitetsvalg kan ikke bekreftes.</p>}
    {r.proposal?.activity_id && <p>Lokalt forslag: {r.available ? label(r.proposal.activity_id) : `aktivitet ${activities.findIndex(a => a.id === r.proposal?.activity_id) + 1}`}</p>}
    {r.comparison && <>
      {r.available && <p>Gjeldende lagret valg: {r.comparison.activity_id ? label(r.comparison.activity_id) : 'Ingen aktivitet valgt'}</p>}
      <button disabled={r.busy || props.suspended} onClick={() => void r.adoptCurrent('Lagret aktivitetsvalg er lastet inn. Det lokale forslaget er fjernet.').then(ok => { if (ok) status.current?.focus(); })}>Last inn lagret aktivitetsvalg</button>
    </>}
    {r.pending && !r.busy && <button disabled={props.suspended} onClick={() => void r.send(undefined, true)}>Kontroller aktivitetsvalget</button>}
    {r.pending && !r.busy && <button disabled={props.suspended || !r.available} onClick={() => void r.send()}>Prøv samme aktivitetsvalg igjen</button>}
    {r.rejected && !r.busy && <button disabled={props.suspended || !r.available} onClick={() => void r.send(r.proposal?.activity_id)}>Prøv avvist aktivitetsvalg igjen</button>}
    {r.rejected && r.saved && <button disabled={r.busy} onClick={() => { r.resolve(r.saved!, 'Avvist aktivitetsvalg er avbrutt. Lagret valg er uendret.'); status.current?.focus(); }}>Avbryt avvist aktivitetsvalg</button>}
  </div>;
  return { viewedActivityId, choose, disabled, actions, available: r.available, savedId: r.saved?.activity_id, unsettled: !!queued || !!r.proposal || r.busy };
}
