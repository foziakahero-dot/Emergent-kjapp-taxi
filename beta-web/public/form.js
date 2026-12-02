const form = document.querySelector('#beta-form');
const status = document.querySelector('#status');
const attribution = new URLSearchParams(location.search);
let token;
let loading;

async function prepare() {
  const response = await fetch('/api/register', { cache: 'no-store' });
  if (!response.ok) throw new Error('Påmeldingen er midlertidig stengt. Prøv igjen senere.');
  token = (await response.json()).token;
}

function show(message, error = false) {
  status.textContent = message;
  status.hidden = false;
  status.toggleAttribute('data-error', error);
  status.focus();
}

loading = prepare().catch((error) => {
  form.hidden = true;
  status.textContent = error.message;
  status.hidden = false;
  status.setAttribute('data-error', '');
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  status.hidden = true;
  try {
    await loading;
    if (!token) await prepare();
    const payload = Object.fromEntries(new FormData(form));
    payload.marketing = form.elements.marketing.checked;
    payload.token = token;
    payload.utm = Object.fromEntries(
      ['source', 'medium', 'campaign', 'content', 'term']
        .filter((key) => attribution.has('utm_' + key))
        .map((key) => [key, attribution.get('utm_' + key).slice(0, 80)])
    );
    const response = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.hidden = true;
    show('Sjekk innboksen og søppelpost. Hvis opplysningene kan registreres, mottar du en lenke for å bekrefte påmeldingen.');
  } catch (error) {
    show(error.message || 'Påmeldingen kunne ikke sendes. Prøv igjen.', true);
  } finally {
    button.disabled = false;
  }
});
