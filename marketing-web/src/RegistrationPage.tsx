import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import BetaWaitlist, { type BetaRole } from "./BetaWaitlist";
import { Brand, Footer } from "./SnarUI";

const options: { role: BetaRole; title: string; description: string; detail: string }[] = [
  { role: "passenger", title: "Jeg vil bruke SNAR", description: "Meld interesse som kunde og få beskjed når neste testgruppe åpner.", detail: "Kunde · Beta-tilgang" },
  { role: "driver", title: "Jeg vil kjøre med SNAR", description: "Registrer interessen din som sjåfør. Tilgang krever gyldig kjøreseddel og godkjenning fra en løyvehaver.", detail: "Sjåfør · Krever godkjenning" },
];

export default function RegistrationPage() {
  const [role, setRole] = useState<BetaRole>("passenger");
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  return (
    <div className="snar-page snar-registration-page">
      <header className="snar-header">
        <div className="snar-shell snar-header-inner">
          <Brand />
          <nav aria-label="Registreringsmeny">
            <Link to="/">Forside</Link>
            <Link to="/loyvehaver">For løyvehavere</Link>
          </nav>
          <Link className="snar-btn snar-btn-secondary" to="/loyvehaver/soknad">Løyvehaver</Link>
        </div>
      </header>

      <main id="content" className="snar-shell snar-registration-main">
        <span className="snar-kicker">KOM I GANG MED SNAR</span>
        <h1>Én plattform.<br />Flere måter å bli med.</h1>
        <p className="snar-registration-lead">Velg hvordan du ønsker å bruke SNAR. Vi sender deg informasjon når riktig registreringsløp er klart.</p>

        <div className="snar-registration-grid">
          {options.map((item) => (
            <article className={role === item.role ? "snar-registration-card is-selected" : "snar-registration-card"} key={item.role}>
              <span className="snar-kicker">{item.detail}</span>
              <h2>{item.title}</h2>
              <p>{item.description}</p>
              <button type="button" className="snar-btn snar-btn-primary" onClick={() => { setRole(item.role); setOpen(true); }}>
                {item.role === "passenger" ? "Registrer som kunde" : "Meld interesse som sjåfør"}
              </button>
            </article>
          ))}
          <article className="snar-registration-card snar-registration-partner">
            <span className="snar-kicker">FIRMA OG LØYVE</span>
            <h2>Jeg representerer en løyvehaver.</h2>
            <p>Send inn virksomhetsopplysninger og nødvendig dokumentasjon. SNAR kontrollerer søknaden før Fleet-tilgang åpnes.</p>
            <Link className="snar-btn snar-btn-secondary" to="/loyvehaver/soknad">Start løyvehaversøknad</Link>
          </article>
        </div>

        <p className="snar-registration-footnote">Kunde- og sjåførinteresse registreres i SNARs eksisterende beta-oversikt. Løyvehaversøknader behandles separat med dokumentkontroll.</p>
      </main>
      <Footer />
      <BetaWaitlist open={open} onClose={() => { setOpen(false); navigate("/registrer"); }} initialRole={role} />
      <style>{`
        .snar-registration-main{padding-block:92px 112px;min-height:calc(100vh - 180px)}
        .snar-registration-main h1{margin:22px 0 18px;font-size:clamp(48px,7vw,82px);line-height:.98;letter-spacing:-.065em}
        .snar-registration-lead{max-width:650px;color:var(--snar-secondary);font-size:18px;line-height:1.65}
        .snar-registration-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:58px}
        .snar-registration-card{display:flex;flex-direction:column;align-items:flex-start;min-height:320px;padding:30px;border:1px solid var(--snar-line);border-radius:24px;background:#fff;box-shadow:0 16px 48px rgba(0,31,63,.045)}
        .snar-registration-card h2{margin:28px 0 12px;font-size:30px;line-height:1.08;letter-spacing:-.04em}
        .snar-registration-card p{margin:0 0 28px;color:var(--snar-secondary);font-size:14px;line-height:1.7}
        .snar-registration-card .snar-btn{margin-top:auto}
        .snar-registration-card.is-selected{border-color:var(--snar-red-deep)}
        .snar-registration-partner{background:var(--snar-subtle)}
        .snar-registration-footnote{margin-top:28px;color:var(--snar-secondary);font-size:13px;line-height:1.6}
        @media(max-width:900px){.snar-registration-grid{grid-template-columns:1fr 1fr}.snar-registration-main{padding-block:64px 80px}}
        @media(max-width:620px){.snar-registration-grid{grid-template-columns:1fr}.snar-registration-card{min-height:260px;padding:24px}.snar-registration-main{padding-block:48px 64px}}
      `}</style>
    </div>
  );
}
