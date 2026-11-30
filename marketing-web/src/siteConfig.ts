const configuredSiteUrl = import.meta.env.VITE_PUBLIC_SITE_URL?.trim();
const configuredFleetUrl = import.meta.env.VITE_FLEET_URL?.trim();

function runtimePublicOrigin() {
  if (configuredSiteUrl) return configuredSiteUrl.replace(/\/$/, "");

  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host === "snarapp.no" || host === "www.snarapp.no") {
      return "https://snarapp.no";
    }
  }

  return "https://snarapp.no";
}

export const PUBLIC_SITE_URL = runtimePublicOrigin();
export const FLEET_URL = configuredFleetUrl || "https://fleet.snarapp.no";
export const CONTACT_EMAIL = "post@snarapp.no";
