// Web has no SecureStore equivalent: the session token sits in localStorage
// and is readable by any script on the origin (XSS = session theft). Accepted
// risk for the web build only; native builds use SecureStore. Do not add new
// secrets here, and keep the web token lifetime/revocation server-side.
const hasLS = typeof localStorage !== 'undefined';

export const storage = {
  getItem: async (key: string) => (hasLS ? localStorage.getItem(key) : null),
  setItem: async (key: string, value: string) => {
    if (hasLS) localStorage.setItem(key, value);
  },
  removeItem: async (key: string) => {
    if (hasLS) localStorage.removeItem(key);
  },
};
