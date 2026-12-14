# Known limits

## Innleveringskandidat 14. desember 2026

- Lokal oppstart med egne volumer følger [README](../../README.md). Eksempel 3 gir to rutetreff. Seks rutetreff i Eksempel 6 gjør ikke manglende fakta i kilden komplette. Understøttede PDF-er har tekstlag og kjent oppsett. Kontroller opplysningene før godkjenning.
- Manuelt valg lagres på én plan og konto. Vent på kvitteringen. Når et svar mangler, bruk kontrollen av det opprinnelige forsøket. På avsluttet skift kan du lese andre aktiviteter uten å skrive over valget. Inspeksjon av en aktivitet endrer ikke aktiv kjøring.
- Siste kjente turdata kan vises ved nettbrudd mens økten er gyldig. Opplysningene kan være utdaterte og skriving krever serverbekreftelse. Ved utløpt eller avvist tilgang skjules privat innhold. Et vanlig fanebytte bevarer uferdige innloggingsfelt i minnet. En ny lasting kan tømme feltene. Passordet lagres ikke av appen for å gjenopprette skjemaet.
- De nye feltprøvene bruker fysisk Lenovo og kontrollerte posisjoner, linjer og kilder. De måler verken presisjonen til mottakeren i trafikk eller tiden til neste automatiske kildekontroll. Et skilt eller varsel kan mangle når veggrunnlaget, overgangen eller posisjonen er usikker. [Prøver og versjonsgrenser](traceability.md).
- Ingen ekstern nøkkel trengs for lokal prøve. Nett og tilgjengelige datakilder kreves for oppdatert vær, nye ruter, veggrunnlag og automatiske avvik. Det lokale eksemplet viser en bestemt dato. Dagens ruteutvalg er 23 linjer. Tidligere feltbevis med 21 er historiske.


**O6 server status on 27 November 2026.** On 27 November, the server booted Ubuntu 7.0.0-44.44. After Jonas upgraded the pending APT packages, the 12:16 CET check found the queue empty, app and PostgreSQL healthy, and the local tunnel readiness check passing. Jonas verified route lookup on mobile. Release `d4153832fae7d8ad69cd0fda7307ccaece650e21` was active. The last verified automatic backup finished at 03:20 CET before the reboot. The [44.44 source review and server checks](../evidence/o6-kernel-44-20261127.md) retain 51 fixed, one unaffected, and four open kernel findings. O3/O5 are complete within scope and O4 remains administratively closed. Aggregate O6, the temporary bounded risk disposition, and the deferred firmware work retain their documented status. The 20 November util-linux source review is complete. The newer initramfs generated during package maintenance was checked by metadata.

## Historical maintenance checkpoints

The dated paragraphs below retain what was known at each checkpoint; their old open/active statements do not override the current status above.

4 November maintenance status: O3 and O5 are complete within documented scope. O4 is administratively closed with recorded verification limits. O6 maintenance, closing checks and triage are complete. Named O6 residual items remain open under the existing temporary risk disposition, and firmware remains deferred. [Maintenance record](../evidence/v1.0.1-maintenance-20261104.md).

3 November O6 handover: the maintenance, closing checks and scoped triage are complete. Jonas allows the named residual items to remain open during password work. Full O6 closure is no longer a general prerequisite for the password release. The temporary acceptance retains its scope. Firmware stays separately deferred. [Decision and operational handover](../evidence/o6-handover-20261103.md).

2 November O5 update: [qualified resolver correction is integrated/deployed](../evidence/o5-deploy-20261102.md) on7921eb5. Technical backup/restore/data/health checks passed; Jonas confirmed the five personal login/save/reopen/cache-interval steps «bestått»; bounded O5 follow-up is complete. O3, O4 and O6 stay open. No password, tag/release or risk-acceptance change. Older active5e521cb statements retain their checkpoint meaning.

2 November update: [qualified O6 maintenance has been executed](../evidence/o6-execution-20261101.md), including actual server-image binding, Python/PG/gosu, systemd259.9, cloudflared2026.10.7, reboot/libc6 activation and a journald compensating setting. Final technical/owner tests and backup/restore passed. The named temporary residual risks were explicitly accepted. The [2November read-only follow-up](../evidence/o6-readonly-20261102.md) completed the scheduled-backup/restore and health closing checks. O6 remains open for unresolved kernel groups and the broad assurance boundary; continued stability is routine follow-up with no agreed minimum waiting period. O3–O5 stay separate. Historical gateway-only statements below retain their original checkpoint.

1 November operational follow-up: the [qualified gateway correction is integrated and deployed](../evidence/o6-gateway-deploy-20261101.md)
at93ee582b1a71a3f7552da1894b570366b89afee1, with fresh verified backup/isolated restore
and owner-confirmed login/display/save/reopen. API/gate/PG and host/tunnel processes
are preserved. O6 remains open for the specifically documented Debian/kernel/runtime
findings and maintenance decisions; no residual risk has been accepted on the owner's
behalf. O3–O5 retain their separate scope. Historical V1 and deployed-version statements
below remain tied to their original control points. v1.0.0 is unchanged.

The subsequent [production-bound ACL/SQLite FTS5 analysis](../evidence/o6-acl-fts5-20261101.md)
excludes the affected call paths within the mapped current application/gate flows,
using source/native dependency analysis and instrumented isolated controls.
The installed libraries remain affected; administrative use, independent code
execution and future changes remain outside that finding. No residual-risk
acceptance, production update or O6 closure is implied.

Local SCOPE-02 V1/D1–D3 and Epic12 are complete after [actual owner acceptance](../evidence/v1-acceptance-2026-10-29.md) and [main integration](../evidence/v1-main-integration-20261029.md). The [current delivery register](delivery-readiness.md) separates controlled project V1 from later course submission. [The Access report](../evidence/access-operations-20261029.md) qualifies O1 at the Cloudflare edge and bounded O2 active-member/email-policy refusal on operational eb0eee3. O3–O6 have bounded results in the [31 October final report](../evidence/v1-final-control-20261031.md); their residual proof limits remain open as explicitly owner-approved operational follow-up after V1. No broad category is marked passed. This later instruction does not erase the earlier local product acceptance.

B6–B10 source repairs are qualified in C1. Existing observations of the older deployed version retain that version and do not certify C1. O1 does not independently observe the origin gate. O2 does not qualify positive allow-B or a general MFA matrix; an initial login without observed MFA and the later fresh Authenticator flow are both retained. The older register listed external Origin/CSRF/cache/write-timing, WAN/IPv6, pre-socket DNS cancellation and broader OS/supply-chain limits. Subsequent O3/O5 completion and O4 administrative closure are reflected above; their recorded evidence boundaries remain. Completed Ubuntu integration is included in V1; its [own tests/owner acceptance](v1-scope-and-operations.md) do not close O3–O6. Stability remains observation; the earlier freeze’s cause is unproven.

The historical scope and qualification limits below remain applicable within their stated sources:

- **12.5 accepted in full by the owner on28October2026.** [Decision and manual observations](../evidence/12-5-owner-acceptance-2026-10-28.md). Epic12 was subsequently closed after D1–D3 acceptance; learning-platform submission is pending. The five planned extensions have not been started by this delivery; the limits below remain applicable.
- **Bounded input.** Only the implemented selectable-text two-column PDF envelope is supported. Scans/arbitrary layouts need manual entry. [Supported input](supported-input.md).
- **No operational automation.** No GPS, live feeds, inferred completion, offline private persistence, audio or Auto theme. Assessment requires local services and operational use requires its server; unsaved edits can be lost when closing/reloading or losing authorization. Keep the page open for explicit unresolved-command recovery.
- **No measured field benefit.** There is no real-work time-saving/safety study. The test corpus and synthetic journeys establish bounded behavior, not source completeness or real-world effectiveness.
- **Device evidence is historical and specific.** Accepted Lenovo/Android/Brave reports from 12.3/12.4 retain their exact builds/routes. The historical12.5 recipe has its own desktop evidence; C1 additionally has actual Lenovo22/22 and explicit personal finger/rotation/theme acceptance in its separate record. TalkBack, all OS/browser settings and complete accessibility compliance remain unqualified.
- **Local assessment versus operational runtime.** Generated credentials and loopback HTTP are appropriate to this disposable demonstration. C1 resolves bounded B6–B10 source follow-ups; the older production/tablet access deployment retains its separate unqualified operational boundaries; see [deferred work](../../_bmad-output/implementation-artifacts/deferred-work.md) and [owner issues](../../.logs/jonas-oisund/issues.md). Integrated Ubuntu now has its own handover/owner-test record; it is unnecessary for local assessment. Historical evidence is not relabelled current-release coverage.
- **Teacher source limit.** The original project-suggestion PDF and Part 1 assessment guide were read locally for the [final requirement mapping](../evidence/v1-final-control-20261031.md#original-course-material-actually-available), and are excluded from Git. Other current instructions, deadline, proposal/solo approval, assessor-account access and complete-submission logistics remain unconfirmed; no grade or complete-course compliance is claimed.
- **Operational maintenance.** The libc6 reboot marker observed on31October was resolved by the controlled1–2November maintenance. That historical marker is not an outstanding task. The 15 November 19:34 check found a new marker for 43-kernel, linux-base and libc6. The subsequent reboot activated 43.43; marker removal has not been rechecked. Follow the dated O6 report.

Exact execution failures/reruns and any additional verification gaps belong to the [12.5 reproduction record](../evidence/12-5-reproduction.md). Existing project issues remain in the owner's issue list; this document does not close them by inference.

The five separately planned extensions are **automatic notices**, **complete route network**, **position-based progression**, **speed limits**, and **GPS speed**. They live on separate `codex/plan-*` planning branches. None is an implemented V1 feature, a prerequisite for this recipe, or started by Story 12.5. The original broader product vision and archived designs must not be read as the delivered feature list.

Run initialization and lifecycle commands sequentially. Existing-container checkout ownership is checked; concurrent first initialization in multiple checkouts is outside this recipe. Keep the original checkout and generated secret files with retained demonstration volumes; do not copy runtime secrets between checkouts to attach old volumes.
