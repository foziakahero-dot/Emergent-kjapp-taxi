import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import BetaWaitlist, { type BetaRole } from "./BetaWaitlist";
import { Footer } from "./SnarUI";
import { mountVehicleTour } from "./vehicleTour";
import "./oslo.css";

function betaDestination() {
  const url = new URL("https://beta.snarapp.no/");
  const params = new URLSearchParams(window.location.search);
  for (const field of ["source", "medium", "campaign", "content", "term"]) {
    const key = "utm_" + field;
    const value = params.get(key);
    if (value) url.searchParams.set(key, value.slice(0, 80));
  }
  return url.href;
}

export default function PremiumHome() {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [betaRole, setBetaRole] = useState<BetaRole>("passenger");
  const menuButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const tour = useRef<HTMLElement>(null);
  const betaUrl = betaDestination();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (tour.current) return mountVehicleTour(tour.current);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [menu]);

  function openBeta(event: React.MouseEvent<HTMLElement>, role: BetaRole = "passenger") {
    trigger.current = event.currentTarget;
    setMenu(false);
    setBetaRole(role);
    setOpen(true);
  }
  return (
    <div className="snar-page" id="top">
      <div className="oslo-web main">
        <header>
          <a className="snar-skip" href="#content">
            Hopp til innhold
          </a>
          <div className="nav wrap">
            <a className="brand" href="#top" aria-label="SNAR forside">
              <img width="43" height="43" src="/assets/figma/logo.svg" alt="" />
              SNAR
            </a>
            <nav
              id="navigation"
              className={menu ? "navlinks open" : "navlinks"}
              aria-label="Hovedmeny"
              onClick={() => setMenu(false)}
            >
              <a href="#how">Slik fungerer det</a>
              <a href="#features">SNAR Assist</a>
              <Link to="/loyvehaver">For løyvehavere</Link>
              <a href={betaUrl}>Oslo-beta</a>
            </nav>
            <button type="button" className="btn" onClick={openBeta}>
              Meld interesse{" "}
              <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 19 19 5M6 5h13v13" />
              </svg>
            </button>
            <button
              ref={menuButton}
              className="burger"
              type="button"
              aria-label={menu ? "Lukk meny" : "Åpne meny"}
              aria-expanded={menu}
              aria-controls="navigation"
              onClick={() => setMenu(!menu)}
            >
              <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 8h18M3 16h18" />
              </svg>
            </button>
          </div>
        </header>
        <main id="content">
          <section className="hero" aria-labelledby="hero-title">
            <div className="scene">
              <img
                width="1942"
                height="809"
                src="/studio/day.webp"
                alt="Illustrasjon av en SNAR-bil ved Operaen i Oslo"
              />
            </div>
            <div className="wrap">
              <div className="copy">
                <div className="tag">
                  <i className="flag" aria-hidden="true" />
                  Norsk mobilitet <i className="dot" /> Oslo-beta
                </div>
                <h1 id="hero-title">
                  Dit du skal.
                  <br />
                  Med SNAR<em>.</em>
                </h1>
                <p className="lead">
                  Bestill bil med sjåfør. Se prisestimatet på forhånd og følg bilen i appen.
                </p>
                <div className="actions row">
                  <button type="button" className="btn" onClick={openBeta}>
                    Meld interesse{" "}
                    <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 19 19 5M6 5h13v13" />
                    </svg>
                  </button>
                  <Link className="text-link" to="/loyvehaver">
                    For løyvehavere{" "}
                    <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 19 19 5M6 5h13v13" />
                    </svg>
                  </Link>
                </div>
              </div>
            </div>
            <small className="caption">Illustrasjon · Bjørvika, Oslo</small>
          </section>
          <section id="how" aria-label="Slik fungerer det">
            <div className="steps wrap">
              <div className="step">
                <div className="ico">
                  <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0" />
                  </svg>
                </div>
                <div>
                  <h2>Velg reisemål</h2>
                  <p>Skriv hvor du vil bli hentet og hvor du skal.</p>
                </div>
              </div>
              <div className="step">
                <div className="ico">
                  <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 16v4h3v-3h12v3h3v-7l-3-7H6l-3 7v3m0-4h18M7 14h1m8 0h1M3 10H1m20 0h2" />
                  </svg>
                </div>
                <div>
                  <h2>Se prisen</h2>
                  <p>Sammenlign biltyper, prisestimat og hentetid.</p>
                </div>
              </div>
              <div className="step">
                <div className="ico">
                  <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M6 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m0 0h9a3 3 0 1 0 0-6H9a3 3 0 1 1 0-6h9m5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0" />
                  </svg>
                </div>
                <div>
                  <h2>Følg turen</h2>
                  <p>Se hvem som henter deg og følg bilen i kartet.</p>
                </div>
              </div>
            </div>
          </section>
          <section
            id="vehicles"
            className="show section wrap"
            ref={tour}
            aria-label="Se hvordan appen fungerer"
          >
            <div className="plate">
              <div className="phone">
                <img
                  width="396"
                  height="858"
                  loading="lazy"
                  src="/studio/vehicle.webp"
                  alt="Forhåndsvisning av SNAR"
                  draggable="false"
                />
                <div className="studio" hidden role="group" aria-label="Roter bilen">
                  <video playsInline muted loop preload="none" aria-hidden="true"></video>
                  <div className="tools">
                    <button type="button" data-turn="-1" aria-label="Roter mot venstre">
                      ←
                    </button>
                    <button type="button" data-spin="" aria-label="Sett rotasjonen på pause">
                      Pause
                    </button>
                    <button type="button" data-turn="1" aria-label="Roter mot høyre">
                      →
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="intro">
              <div className="tag">I appen</div>
              <h2>
                Én tur.
                <br />
                Flere muligheter<em>.</em>
              </h2>
              <p className="explain" aria-live="polite">
                Se pris og hentetid for de ulike bilene. Dra over bilen for å se den fra en annen vinkel.
              </p>
              <div className="demo" role="group" aria-label="Eksempler fra appen">
                <button
                  type="button"
                  data-step="home"
                  data-image="/studio/home.webp"
                  data-info="Velg et lagret sted eller skriv inn et nytt reisemål. Du kan også bestille med tekst eller tale."
                  aria-pressed="false"
                >
                  Hjem
                </button>
                <button
                  type="button"
                  data-step="route"
                  data-image="/studio/route.webp"
                  data-info="Sjekk hentested, reisetid og hvor langt du skal. Du kan justere hentestedet før du velger bil."
                  aria-pressed="false"
                >
                  Rute
                </button>
                <button
                  type="button"
                  data-step="vehicle"
                  data-image="/studio/vehicle.webp"
                  data-info="Se pris og hentetid for de ulike bilene. Dra over bilen for å se den fra en annen vinkel."
                  aria-pressed="true"
                >
                  Bilvalg
                </button>
              </div>
              <small className="info">Illustrert kart og eksempelpriser. Skjermene kan variere.</small>
            </div>
          </section>
          <div className="band">
            <div className="section wrap">
              <section id="features">
                <div className="tag">SNAR Assist</div>
                <h2>
                  Bare si hvor du skal<em>.</em>
                </h2>
                <p>
                  Fortell SNAR hvor du vil bli hentet og hvor du skal. Du ser ruten og prisestimatet før du
                  bekrefter. Når en sjåfør har godtatt turen, kan du se navn, bil og registreringsnummer og
                  dele reisen.
                </p>
                <Link className="text-link" to="/help#faq">
                  Spørsmål og svar{" "}
                  <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 19 19 5M6 5h13v13" />
                  </svg>
                </Link>
              </section>
              <section id="drivers">
                <div className="tag">Sjåfør og flåte</div>
                <h2>
                  Kjør med SNAR<em>.</em>
                </h2>
                <p>
                  Som sjåfør trenger du gyldig kjøreseddel og tilknytning til en godkjent løyvehaver. Har du
                  egne løyver, kan du søke om tilgang for flåten din.
                </p>
                <div className="actions row">
                  <button type="button" className="text-link" onClick={(e) => openBeta(e, "driver")}>
                    For sjåfører{" "}
                    <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 19 19 5M6 5h13v13" />
                    </svg>
                  </button>
                  <Link className="text-link" to="/loyvehaver">
                    For løyvehavere{" "}
                    <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 19 19 5M6 5h13v13" />
                    </svg>
                  </Link>
                </div>
              </section>
            </div>
          </div>
          <section className="end" id="download">
            <div className="wrap">
              <h2>Vil du prøve SNAR?</h2>
              <button type="button" className="btn" onClick={openBeta}>
                Meld interesse for beta{" "}
                <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 19 19 5M6 5h13v13" />
                </svg>
              </button>
              <a className="text-link beta-more" href={betaUrl}>
                Se Oslo-betaen{" "}
                <svg className="svg" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 12h16m-7-7 7 7-7 7" />
                </svg>
              </a>
            </div>
          </section>
        </main>
      </div>
      <Footer />
      <BetaWaitlist open={open} onClose={close} returnFocusTo={trigger.current} initialRole={betaRole} />
    </div>
  );
}
