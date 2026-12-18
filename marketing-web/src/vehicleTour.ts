// Use the same crop as the vehicle picker in the 396 × 858 app preview.
export function mountVehicleTour(root: HTMLElement) {
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const screen = get<HTMLImageElement>(".phone img");
  const film = get<HTMLVideoElement>(".phone video");
  const area = get<HTMLElement>(".studio");
  const toggle = get<HTMLButtonElement>("[data-spin]");
  const explain = get<HTMLElement>(".explain");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const slides = [...root.querySelectorAll<HTMLButtonElement>("[data-step]")];
  let visible = false;
  let requested = !reduce.matches;
  let current = "";
  let failed = false;
  let drag: { x: number; time: number } | null = null;
  let lastSeek = 0;

  function label() {
    toggle.textContent = requested ? "Pause" : "Spill";
    toggle.setAttribute("aria-label", requested ? "Sett rotasjonen på pause" : "Start rotasjon");
  }
  function sync() {
    if (signal.aborted) return;
    const shown = current === "vehicle" && visible && !document.hidden && !failed;
    if (shown && !film.hasAttribute("src")) film.src = "/studio/premium.mp4";
    if (!shown || !requested) film.pause();
    else
      film.play().catch((err) => {
        if (!signal.aborted && err.name !== "AbortError") {
          requested = false;
          label();
        }
      });
    label();
  }
  function setSlide(tab: HTMLButtonElement) {
    const step = tab.dataset.step!;
    if (current === step) return;
    current = step;
    screen.src = tab.dataset.image!;
    screen.alt = "SNAR i appen · " + tab.textContent;
    explain.textContent = tab.dataset.info!;
    area.hidden = current !== "vehicle" || failed;
    slides.forEach((b) => b.setAttribute("aria-pressed", String(b === tab)));
    sync();
  }
  function seek(t: number) {
    requested = false;
    sync();
    if (film.duration > 0) film.currentTime = ((t % film.duration) + film.duration) % film.duration;
  }
  function dragTo(event: PointerEvent) {
    if (drag && Math.abs(event.clientX - drag.x) > 3) {
      seek(drag.time + (film.duration * (event.clientX - drag.x)) / area.clientWidth);
    }
  }
  film.addEventListener(
    "error",
    () => {
      failed = true;
      area.hidden = true;
    },
    { signal },
  );
  film.addEventListener("loadeddata", () => area.classList.add("loaded"), { signal });
  for (const tab of slides) tab.addEventListener("click", () => setSlide(tab), { signal });
  toggle.addEventListener(
    "click",
    () => {
      requested = !requested;
      sync();
    },
    { signal },
  );
  for (const btn of area.querySelectorAll<HTMLButtonElement>("[data-turn]")) {
    btn.addEventListener(
      "click",
      () => seek(film.currentTime + (Number(btn.dataset.turn) * film.duration) / 12),
      { signal },
    );
  }
  area.addEventListener(
    "pointerdown",
    (event) => {
      if ((event.target as Element).closest("button") || !event.isPrimary) return;
      area.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, time: film.currentTime };
    },
    { signal },
  );
  area.addEventListener(
    "pointermove",
    (event) => {
      if (performance.now() - lastSeek < 48) return;
      lastSeek = performance.now();
      dragTo(event);
    },
    { signal },
  );
  area.addEventListener(
    "pointerup",
    (e) => {
      dragTo(e);
      drag = null;
    },
    { signal },
  );
  area.addEventListener(
    "pointercancel",
    () => {
      drag = null;
    },
    { signal },
  );
  reduce.addEventListener(
    "change",
    () => {
      requested = !reduce.matches;
      sync();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", sync, { signal });
  const observer = new IntersectionObserver(
    (entries) => {
      visible = entries.some((e) => e.isIntersecting);
      sync();
    },
    { rootMargin: "120px" },
  );
  observer.observe(root);
  setSlide(slides.find((b) => b.getAttribute("aria-pressed") === "true") ?? slides[0]);
  return () => {
    lifetime.abort();
    observer.disconnect();
    film.pause();
    film.removeAttribute("src");
    film.load();
  };
}
