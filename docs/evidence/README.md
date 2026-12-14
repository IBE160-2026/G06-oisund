# Finn riktig testbevis

**For dagens kandidat** bruker du [sluttkontrollen](../../README.md#sluttkontroll-14-desember-2026), [de tolv kravene](../submission/traceability.md) og [Lenovo-bildene](../submission/lenovo/README.md). Du kan [prøve appen](../submission/proveguide.md) uten å pakke ut noe her.

## Hvorfor ligger det så mange filer her?

En enkelt nettleserprøve kan lagre kommando, logg, testgrunnlag, skjermbilder og Playwright-spor. Også avbrudd og mislykkede forsøk er bevart. Antall arkiver er derfor ingen telling av beståtte tester. Resultatene gjelder byggene som står i rapportene.

| Historisk prøve | Les konklusjonen først | Rådata |
| --- | --- | --- |
| 12.3 · skjerm, nattvisning og tastaturfokus | [Arbeid og tester](12-3-handoff.md) og [Lenovo og aksept](12-3-device-acceptance-2026-10-27.md) | [55 arkiver](testarkiv.md#story-123) · 60,8 MiB |
| 12.4 · hele skiftflyten og ny importflyt | [Endring etter utprøving](12-4-import-experience.md) og [godkjenning](12-4-owner-acceptance-2026-10-28.md) | [67 arkiver](testarkiv.md#story-124) · 122,4 MiB |
| V1-oppfølging · bygg, API, nettleser og tilgang | [Kvalifisering](../submission/v1-followup-qualification.md) og [V1-aksept](v1-acceptance-2026-10-29.md) | [48 arkiver](testarkiv.md#v1-oppfølging) · 38,8 MiB |
| Enheter og samlede rådata | [12.3](12-3-device-testing-2026-10-27.md) og [12.4](12-4-import-experience-device-2026-10-28.md) | [Fem separate arkiver](testarkiv.md#enheter-og-samlede-rådata) |
| Ubuntu og tilgang | [O3–O5](o3-o5-night-20261102.md) og [O6](o6-execution-20261101.md) | [Driftslogger](o6-execution-20261101/) med blant annet komprimerte JSON-rapporter. Disse inngår ikke i tallene over. |
| V2 · posisjon og veg | [Progresjon](v2-position-progression.md), [veggrunnlag](v2-road-source-20261120.md) og [feltprøver](../v2-field-trial.md) | [Feltlogg](../feltlogg-2026-12-01.md) og [prøver på Android](../v2-android-test-handoff.md) |

## Følg én kjøring fra resultat til rådata

1. Åpne [nettleserkjøringen med ID 68b5099b](12-4-browser-20261028T134921459395Z-68b5099b.json). Kommandoen viser hvilke tester som kjørte. Både `exit_code` og `gate_exit_code` var 1. Dette forsøket feilet.
2. [Indeksen](12-4-bundles/20261028T134921459395Z-68b5099b-browser.index.json) inneholder SHA-256 for hele arkivet og enkeltfiler. Samme tidsstempel og ID følger arkivet. Feltet `durable_bundle` i resultatet peker på den lagrede stien.
3. Les [en senere kjøring med kode 0](12-4-browser-20261028T150525812602Z-427d7a87.json). Sammenlign testutvalget før du trekker en konklusjon. [Jonas’ godkjenning](12-4-owner-acceptance-2026-10-28.md) bygger også på utprøving på nettbrett.

Stiene er bevart fordi både resultatfiler og [verifikasjonsskriptet for 12.3](../../scripts/verify-story123.py) bruker dem. [Arkivregisteret](testarkiv.md) samler koblingene uten å endre bevisene.
