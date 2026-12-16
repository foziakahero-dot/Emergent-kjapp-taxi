# SNAR Assist

Implementert i `feat/snar-assist-notifications-mvp-20261214`. Sammenligningsgrunnlag er `qa/snar-v10-phase5-staging-e2e`.

| Flate | Inngang og funksjon |
| --- | --- |
| Kunde | Profil → Support → SNAR Assist. Chat på norsk og engelsk, tur- og betalingsstatus, og egne supportsaker. Turdetalj og kvittering åpner support for valgt tur. |
| Sjåfør | Profil → SNAR Assist Driver, eller hjelpesymbolet i meldinger på aktiv tur. Svar om oppdrag, provisjon og oppgjør, navigasjon og dokumenter. Kontakt driftssentralen gjennom en prioritert sak. |
| Admin | Support → SNAR Support Center. Felles innboks, samtaler, P1–P4, tildeling, interne notater, vaktinnstillinger, varslingslogg og 30-dagers statistikk for appsaker. |

Nye appforespørsler bruker den eksisterende AI-providerintegrasjonen til å velge en kategori. Brukeren mottar faste svar fra `backend/support_answers.py`. Tur- og betalingsstatus slås opp i FastAPI med innlogget bruker eller tildelt sjåfør som vilkår. Kritiske meldinger sendes direkte til support og viser 112. Support har ingen tilkobling til refusjons- eller oppgjørshandlinger. Menneskelige svar og interne notater ligger i den eksisterende `support_tickets`-samlingen. Appene mottar kun tillatte saksfelt. Saksinnhold støttes av kontodataeksport og sletting, og nye meldinger maskerer gjenkjennelige kontakt- og hemmelighetsverdier.

## Varsler og aktivering

- Vanlige turvarsler bruker eksisterende push. Nye SMS-hendelser ved registrert ankomst, sjåføravbrudd og mislykket automatisk betaling bruker faste maler.
- Supportarbeideren behandler saksinntak og svar, og sender en ekstra SMS og push til reservevakten etter fem minutter dersom P1-saken fortsatt er åpen og ubekreftet. Vaktansvarlig kan bekrefte saken i innboksen.
- QA-modus med `APP_ENV=qa` og `QA_SNAR_ASSIST_SMS_DRY_RUN=true` registrerer simulerte varsler mot testaliaser. Varsler i denne modusen sendes aldri til leverandørene.
- Faktisk utsendelse er av som standard. Koden krever `APP_ENV=production` og eksplisitt `SNAR_ASSIST_LIVE_DELIVERY=true`. Twilio krever `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` og `TWILIO_FROM_NUMBER` (eller `TWILIO_PHONE_NUMBER`). E-post bruker eksisterende Resend-oppsett. Superadmin velger vaktansvarlig, reserve og e-postmottaker blant aktive supportmedarbeidere.
- MongoDB gir unike nøkler per hendelse, kanal og mottaker. Saksvarsler avledes fra lagret inntak og svar. Tur-SMS kølegges etter at statusendringen er lagret. En databasefeil i det korte intervallet kan medføre at en tur-SMS uteblir. Uavklart leverandørutfall logges uten automatisk ny innsending. Loggene utløper etter 30 dager.
- Leverandørens mottak av en forespørsel og bekreftet levering til en enhet er ulike tilstander. Eksisterende push og Resend rapporteres her på innsendingsnivå.

## Skjermbilder

- [Kundeappen med svar fra kunnskapsbasen](../evidence/2026-12-14/snar-assist/kunde-chat.png)
- [Sjåførappen med råd om navigasjon](../evidence/2026-12-14/snar-assist/sjaafor-chat.png)
- [Sjåførens sak med svar fra driftssentralen](../evidence/2026-12-14/snar-assist/sjaafor-sak.png)
- [Support Center med kritisk sak](../evidence/2026-12-14/snar-assist/support-center.png)

Skjermbildene er fra de faktiske Expo- og adminappene i nettleser, koblet til en isolert FastAPI- og MongoDB-instans med fiktive kontoer og testdata.

## Verifisering

Backendtestene dekker kunnskapsbase, AI-feil og testaliaser, utgående deduplisering og eskalering. En separat lokal FastAPI- og MongoDB-instans ble brukt til å kontrollere autentisering, rolle- og kontoisolasjon, turkontekst, engelsk betalingsstatus, kritisk sak, internnotater, deduplisert saksdialog og supportstatistikk. Ved utviklergjennomgang må ny kundetekst og sjåførtekst i kunnskapsbasen gjennom ordinær innholdsgodkjenning.

Produksjonsintegrasjoner, faktiske utsendelser, leveringskvitteringer og kjøring på iOS- og Android-enheter må verifiseres separat.

## Personlig oppfølging

I Support Center velger superadmin ønsket aktiv supportkonto under «Ansvarlig for personlig oppfølging og e-post». Valget gjelder også e-postmottaker ved ordinært saksinntak. Personlige saker, klager, refusjoner, oppgjør og direkte meldinger til driftssentralen tildeles denne medarbeideren ved opprettelse. Kritiske saker følger eksisterende vaktløp. Hvis ingen gyldig ansvarlig finnes, blir saken i fellesinnboksen. Andre med supporttilgang kan fortsatt lese og besvare saken.

I begge apper foreslås personlig behandling ved bestemte formuleringer og gjentatte spørsmål. Brukeren velger selv å sende egne meldinger og utkast fra samtalen. Ved mer enn 4000 tegn må brukeren sende et sammendrag. AI-svar legges ikke ved. En bekreftet innsending åpner sakstråden. Ved automatisk opprettet hastesak vises en lenke til saken. Varselkanaler beholder eksisterende aktiveringskrav.

Rull ut backend først. Test med testkontoer i begge apper, sjekk tildeling og at svar vises bare hos rett bruker. Kontroller vakter og mottaker før aktivering av varsler.
