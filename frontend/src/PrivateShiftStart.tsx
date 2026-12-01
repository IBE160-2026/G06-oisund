import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { osloDateTime } from './dayOverview';
import { useWorkdayResource, type ResourceProps } from './useWorkdayResource';
import { validLifecycle, type Lifecycle } from './PrivateWorkdayProgress';

import { PrivateTrafficNotices } from './PrivateTrafficNotices';

export function PrivateShiftStart(props: ResourceProps & { plannedStart: string; startEntry?: RefObject<HTMLButtonElement | null>; factsAvailable: boolean; readOnly?: boolean; changed?: () => void; started?: () => void; enterFullscreen: () => void; leaveFullscreen: () => void; blocked: boolean; reviewing: boolean; review: (value: boolean) => void; bus?: { physical_bus: string | null; revision: number }; busForm: ReactNode }) {
  const resource = useWorkdayResource<Lifecycle>(props, 'start', validLifecycle,
    v => v.state === 'active' && v.revision === 1);
  const { saved, pending, rejected, busy, message, load, send, resolve } = resource;
  const available = resource.available && props.factsAvailable;
  const status = useRef<HTMLParagraphElement>(null);
  const entered = useRef(false);
  const title = useRef<HTMLHeadingElement>(null), returnTo = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (props.reviewing && !element.open) { element.showModal(); title.current?.focus(); }
    if (!props.reviewing && element.open) element.close();
  }, [props.reviewing]);
  function cancel() { props.review(false); window.setTimeout(() => returnTo.current?.focus(), 0); }
  useEffect(() => { if (saved) props.changed?.(); }, [saved?.revision]);
  function start(choice = pending?.bus_choice ?? (rejected ? resource.proposal?.bus_choice : undefined) ?? 'known') {
    const known = choice === 'known';
    entered.current = known;
    if (known) props.enterFullscreen();
    void send(undefined, false, { bus_choice: choice, bus_revision: props.bus?.revision });
  }
  useEffect(() => {
    if (busy) return;
    if (message === 'Skiftstart er lagret.') {
      status.current?.focus();
      if (entered.current || props.bus?.physical_bus) props.started?.();
    } else if (entered.current) {
      props.leaveFullscreen();
    }
    entered.current = false;
  }, [busy, message]);
  const canConfirm = available && !!props.bus && !props.readOnly && !busy && !props.blocked
    && !props.suspended && saved?.state === 'confirmed';
  return <section className="private-shift-start" aria-label="Skiftstart">
    <div hidden={props.reviewing}>
    <h4>Skiftstart</h4>
    <p ref={status} tabIndex={-1} role="status" aria-label="Skiftstatus">{message}</p>
    <p><strong>{pending ? 'Skiftstart er uavklart' : saved && available ? saved.state === 'active' ? 'Startet manuelt' : ['ended', 'aborted'].includes(saved.state) ? 'Skiftet er avsluttet' : 'Ikke startet' : 'Skiftstatus er ukjent / utilgjengelig'}</strong></p>
    {saved && available && saved.started_at && <p>Faktisk start (lagret av serveren): {osloDateTime(saved.started_at)}</p>}
    {pending ? <div className="controls"><button disabled={busy || props.suspended} onClick={() => start()}>Prøv samme skiftstart igjen</button><button disabled={busy || props.suspended} onClick={() => { entered.current = pending.bus_choice === 'known'; void send(undefined, true); }}>Kontroller skiftstarten</button></div>
      : !props.readOnly && !rejected && saved && available && saved.state === 'confirmed' && <button ref={props.startEntry} disabled={busy || props.suspended || props.blocked} onClick={event => { returnTo.current = event.currentTarget; props.review(true); }}>Start skift</button>}
    {rejected && saved && <div className="controls"><button hidden={props.readOnly} disabled={!available || busy || props.suspended} onClick={() => start()}>Prøv avvist skiftstart igjen</button><button disabled={busy || props.suspended} onClick={() => { resolve(saved, 'Avvist skiftstart er avbrutt. Lagret skiftstatus er uendret.'); status.current?.focus(); }}>Avbryt avvist skiftstart</button></div>}
    <button disabled={busy || props.suspended} onClick={() => void load()}>Hent skiftstatus igjen</button>
    </div>
    <dialog ref={dialog} aria-label="Bekreft skiftstart" onCancel={event => { event.preventDefault(); if (!props.blocked && !busy) cancel(); }}>
      {props.reviewing && <><h2 ref={title} tabIndex={-1}>Start skiftet?</h2>
        <PrivateTrafficNotices available={available && !props.suspended} request={props.request} />
        {available && <p>Planlagt start {osloDateTime(props.plannedStart)}.</p>}
        {props.bus?.physical_bus ? <p>Buss {props.bus.physical_bus}</p> : props.busForm}
        <div className="controls">
          {props.bus?.physical_bus
            ? <button disabled={!canConfirm} onClick={() => { props.review(false); start('known'); }}>Bekreft skiftstart</button>
            : <button disabled={!canConfirm} onClick={() => { props.review(false); start('unassigned'); }}>Buss ikke tildelt ennå</button>}
          <button disabled={props.blocked || busy} onClick={cancel}>Tilbake uten å starte</button>
        </div></>}
    </dialog>
  </section>;
}
