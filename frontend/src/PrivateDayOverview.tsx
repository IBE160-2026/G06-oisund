import type { Content } from './PrivateDrafts';
import { activityFactMissing, currentUncertainty, displayFact, currentUnknowns, importIssues, originalActivity, sameFact } from './draftInterpretation';
import { dayTypeLabels, osloDateTime, projectDay, type DayMember } from './dayOverview';
import { outcomeLabels, type Outcome } from './PrivateWorkdayProgress';

const known = (value: string | null | undefined) => activityFactMissing(value) ? 'Ukjent' : value;
const fieldNames: Record<string, string> = { type: 'Aktivitetstype', raw_code: 'Kode', start: 'Start', end: 'Slutt', source_start: 'Kildestart', source_end: 'Kildeslutt', from_place: 'Fra sted', to_place: 'Til sted', trip: 'Turnummer', line: 'Linje' };
const interval = (start: string, end: string) => `${osloDateTime(start)} – ${osloDateTime(end)}`;
function Duty({ member }: { member: DayMember }) {
  return <p>Vognløp: {known(member.duty)} · Sanntidsverdi: {member.suffix ?? (member.duty?.startsWith('CAR') ? 'Ikke utledet for CAR' : 'Ukjent')}</p>;
}
type OverviewProps = { readOnly?: boolean; selectedId?: string | null; destinations?: ReadonlyMap<string, string | null>; outcomes?: { activity_id: string; outcome: Outcome }[] };
function Member({ member, content, grouped = false, readOnly, selectedId, outcomes, destinations }: { member: DayMember; content: Content; grouped?: boolean } & OverviewProps) {
  const a = member.activity;
  const original = originalActivity(content, a.id);
  const corrected = original && Object.entries(original).filter(([field, value]) => !sameFact(field, a[field], value)).map(([field]) => field);
  const unknowns = currentUnknowns({ ...a, type: member.kind });
  const identifiers = [['line', 'Linje'], ['trip', 'Tur'], ['direction', 'Retning']].filter(([field]) => member.kind === 'trip' || field === 'trip' && ['deadhead', 'deadhead_car', 'Tomkjøring med CAR', 'CAR'].includes(member.kind) || !activityFactMissing(a[field]));
  return <div className="day-member" data-activity-id={a.id} aria-current={selectedId === a.id ? 'true' : undefined}>
    {selectedId === a.id && <p className="activity-selection-marker">{readOnly ? 'Aktivitet i lesevisning' : 'Manuelt valgt aktivitet'}</p>}
    {outcomes && <p>Registrert aktivitetsstatus: <strong>{outcomeLabels[outcomes.find(item => item.activity_id === a.id)?.outcome ?? 'unregistered']}</strong></p>}
    {grouped && <><p><strong>{dayTypeLabels[member.kind] ?? 'Ukjent aktivitetstype'}</strong></p><p>{interval(a.start!, a.end!)}</p></>}
    {a.raw_code && <p>Kode: {displayFact('raw_code', a.raw_code)}</p>}
    {a.type !== member.kind && <p>Oppgitt type: {known(displayFact('type', a.type))} · Bekreftet klassifisering: {dayTypeLabels[member.kind] ?? member.kind}</p>}
    <p>Fra: {known(a.from_place)} → Til: {known(a.to_place)}</p>
    {identifiers.length > 0 && <p>{identifiers.map(([field, label]) => `${label}: ${known(a[field])}${field === 'direction' && destinations?.get(a.id) ? ' · ' + destinations.get(a.id) : ''}`).join(' · ')}</p>}
    <Duty member={member} />
    {unknowns.length > 0 && <p>Ukjent: {unknowns.join(', ')}.</p>}
    {currentUncertainty(content, a) && <p className="day-uncertainty">Usikkerhet: {currentUncertainty(content, a)}</p>}
    <details><summary>Kilde og rettelser · aktivitet {member.index + 1}</summary>
      <p>Kilde / manuell rettelse: {known(a.provenance)}</p>
      <p>{original ? corrected?.length ? 'Rettet fra opprinnelig tolkning.' : 'Bevarte fakta fra opprinnelig tolkning.' : 'Manuelt opprettet aktivitet.'}</p>
      {original && <dl>{Object.entries(original).map(([field, value]) => <div key={field}><dt>{fieldNames[field] ?? field}{corrected?.includes(field) ? ' · rettet' : ''}</dt><dd>Bekreftet: {known(displayFact(field, a[field]))} · Opprinnelig: {known(displayFact(field, value))}</dd></div>)}</dl>}
      {(a.source_start || a.source_end) && <p>Kildeklokker: {known(a.source_start)} – {known(a.source_end)}</p>}
    </details>
  </div>;
}

export function PrivateDayOverview({ content, classifications, finalEnd, expiresAt, ...selection }: { content: Content; classifications: Record<string, string>; finalEnd: string; expiresAt: string } & OverviewProps) {
  const day = projectDay(content, classifications);
  const first = day.reporting[0];
  const header = content.import_metadata?.header;
  const sourceStart = typeof header?.start_instant === 'string' && Number.isFinite(Date.parse(header.start_instant)) ? osloDateTime(header.start_instant) : header?.start;
  const issues = importIssues(content);
  const unmatched = issues.filter(issue => !content.activities.some(activity => activity.id === issue.activityId));
  const sourceWarning = (text: string, index: number) => <p className="day-source-information" key={index}>Opprinnelig kildeusikkerhet (før rettelser og bekreftelse): {text} Bekreftede fakta i oversikten gjelder.</p>;
  return <section className="day-overview" aria-label="Dagsoversikt">
    <h3>Dagen din · bekreftet plan</h3>
    <p>Tjenestedato: <span>{content.service_date}</span>. Alle kalenderdatoer og klokkeslett vises i Europe/Oslo.</p>
    <div className="day-reporting"><h4>Oppmøte</h4>
      {first ? <p><strong>{osloDateTime(first.activity.start!)}</strong> · Sted: {known(first.activity.from_place)}</p> : <p><strong>Ukjent · ingen bekreftet Sign-on.</strong></p>}
      {!first && header?.start && <p>Kildeinformasjon · start i overskriften: {String(sourceStart)}. Dette er ikke et bekreftet oppmøte.</p>}
      {day.reporting.slice(1).map(member => <p key={member.activity.id}>Senere oppmøte: {osloDateTime(member.activity.start!)} · Sted: {known(member.activity.from_place)}</p>)}
    </div>
    <p><strong>Planlagt siste aktivitetsslutt: {osloDateTime(finalEnd)}.</strong></p>
    <p>Fast utløpsfrist: {osloDateTime(expiresAt)}. Visning og bussendringer forlenger ikke fristen.</p>
    <p>Opplysningene er planlagte. Vognløp og CAR fastslår ikke faktisk buss eller bussbytte.</p>
    {unmatched.map((issue, index) => sourceWarning(issue.text, index))}
    <ol className="day-list" role="list" aria-label="Planlagte aktiviteter og tidsrom">{day.rows.map(row => row.type === 'gap'
      ? <li className="day-gap" key={row.id}><strong>Uklassifisert tidsrom</strong><p>{interval(row.start, row.end)}</p><p>Ingen aktivitet er oppgitt for tidsrommet.</p></li>
      : <li className="day-activity" key={row.id} data-day-row={row.id}>
        <h4>{row.label}</h4><p className="day-time">{interval(row.start, row.end)}</p>
        {row.members.length > 1 && row.members.filter(m => m.activity.id === selection.selectedId).map(m =>
          <p className="activity-selection-marker" key={m.activity.id}>{selection.readOnly ? 'Aktivitet i lesevisning' : 'Manuelt valgt aktivitet'} i denne pausegruppen: aktivitet {m.index + 1}.</p>)}
        {row.members.length > 1 && selection.outcomes && <p>Registrerte aktivitetsstatuser i pausegruppen: {row.members.map(member => `aktivitet ${member.index + 1}: ${outcomeLabels[selection.outcomes!.find(item => item.activity_id === member.activity.id)?.outcome ?? 'unregistered']}`).join(' · ')}.</p>}
        {row.overlap && <p className="day-uncertainty">Overlapper en tidligere planlagt aktivitet.</p>}
        {issues.filter(issue => row.members.some(member => member.activity.id === issue.activityId)).map((issue, index) => sourceWarning(issue.text, index))}
        {row.members.length > 1 ? <><p>{row.members.length} sammenhengende pauserader. Vognløp: {row.members.filter((member, index) => index === 0 || member.duty !== row.members[index - 1].duty).map(member => `${osloDateTime(member.activity.start!)}: ${member.duty ?? 'Ukjent'} (sanntidsverdi ${member.suffix ?? 'ukjent / ikke utledet'})`).join(' → ')}. Hver del vises i detaljene.</p>
          {row.members.map(member => <div key={member.activity.id}>{currentUnknowns({ ...member.activity, type: member.kind }).length > 0 && <p>Del {member.index + 1} · Ukjent: {currentUnknowns({ ...member.activity, type: member.kind }).join(', ')}.</p>}{currentUncertainty(content, member.activity) && <p className="day-uncertainty">Del {member.index + 1} · Usikkerhet: {currentUncertainty(content, member.activity)}</p>}</div>)}
          <details><summary>Vis {row.members.length} pauserader</summary>{row.members.map(member => <Member key={member.activity.id} member={member} content={content} grouped {...selection} />)}</details></>
          : <Member member={row.members[0]} content={content} {...selection} />}
      </li>)}</ol>
  </section>;
}
