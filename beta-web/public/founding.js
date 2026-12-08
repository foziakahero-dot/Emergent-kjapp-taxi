const frames = [...document.querySelectorAll('.shot')];
const controls = [...document.querySelectorAll('.steps button')];
const toggle = document.querySelector('#demo-toggle');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let step = 0;
let timer;

function render(index) {
  step = index;
  for (const [position, frame] of frames.entries()) {
    const active = position === step;
    frame.classList.toggle('visible', active);
    if (active) frame.removeAttribute('aria-hidden');
    else frame.setAttribute('aria-hidden', 'true');
    if (active) controls[position].setAttribute('aria-current', 'step');
    else controls[position].removeAttribute('aria-current');
  }
  document.querySelector('#demo-step').textContent = controls[index].ariaLabel;
}

function play(active) {
  clearInterval(timer);
  timer = active ? setInterval(() => render((step + 1) % frames.length), 2000) : undefined;
  toggle.toggleAttribute('data-playing', active);
  toggle.ariaLabel = active ? 'Sett demonstrasjonen på pause' : 'Spill demonstrasjonen';
}

toggle.addEventListener('click', () => play(!timer));
controls.forEach((button, index) => button.addEventListener('click', () => {
  play(false);
  render(index);
}));
reducedMotion.addEventListener('change', () => play(!reducedMotion.matches));
play(!reducedMotion.matches);

const sticky = document.querySelector('.mobile-action');
new IntersectionObserver(([form]) => { sticky.hidden = form.isIntersecting; }, { threshold: .13 })
  .observe(document.querySelector('#pamelding'));

async function updateCapacity() {
  try {
    const response = await fetch('/api/campaign', { cache: 'no-store' });
    if (!response.ok) return;
    const { claimed, limit } = await response.json();
    if (limit !== 500 || !Number.isInteger(claimed) || claimed < 0 || claimed > limit) return;
    document.querySelector('#capacity-label').textContent = `${claimed} av ${limit} plasser bekreftet`;
    document.querySelector('#capacity-bar').value = claimed;
    document.querySelector('.capacity').hidden = false;
    if (claimed === limit) {
      document.querySelector('.offer-copy').textContent = 'Alle kampanjeplassene er bekreftet. Du kan fortsatt melde deg på ventelisten til Oslo-betaen.';
      document.querySelector('.discount').hidden = true;
      document.querySelector('#form-title + p').textContent = 'Meld deg på ventelisten. Vi kontakter deg når vi kan tilby tilgang.';
      document.querySelectorAll('.campaign-cta').forEach(link => { link.firstChild.textContent = 'Meld deg på ventelisten '; });
    }
  } catch {
    // The campaign card stays hidden until a real total can be read.
  }
}
updateCapacity();
setInterval(updateCapacity, 60000);
