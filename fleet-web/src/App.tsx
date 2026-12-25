import React, { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, apiError, FleetMe, TOKEN_KEY } from './api';
import { useAuth } from './auth';
import DriverSignup from './DriverSignup';
import { DriversV2Page } from './FleetV2DriversPage';
import { Driver360Page, InvitationsPage, OperationsDashboardPage } from './FleetV2Pages';
import FigmaDocumentsPage from './FigmaDocumentsPage';
import FigmaSettingsPage from './FigmaSettingsPage';
import { FigmaFinancePage, FigmaLiveOpsPage, FigmaTripsPage, FigmaVehiclesPage } from './FigmaOperationsPages';
import { SnarForgotPasswordPage, SnarLoginPage, SnarResetPasswordPage } from './SnarAuthPages';
import SupportAiPage from './SupportAiPage';

const NAV = [
  { to: '/', label: 'Oversikt', end: true, icon: '⌂' },
  { to: '/live', label: 'Live kart', icon: '●' },
  { to: '/sjaforer', label: 'Sjåfører', icon: '◎' },
  { to: '/kjoretoy', label: 'Kjøretøy', icon: '◇' },
  { to: '/invitasjoner', label: 'Invitasjoner', icon: '＋' },
  { to: '/turer', label: 'Turer', icon: '↗' },
  { to: '/okonomi', label: 'Økonomi', icon: '○' },
  { to: '/dokumenter', label: 'Dokumenter', icon: '▤' },
  { to: '/meldinger', label: 'Meldinger / SNAR AI', icon: '✦' },
  { to: '/bedrift', label: 'Innstillinger', icon: '□' },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand snar-brand ${compact ? 'compact' : ''}`} aria-label="SNAR Fleet">
      <span className="snar-brand-mark" aria-hidden="true"><i /><i /></span>
      <span className="snar-brand-type">
        <span className="brand-word">SNAR</span>
        <span className="brand-sub">FLEET</span>
      </span>
    </div>
  );
}

function PortalShell() {
  const { logout } = useAuth();
  const [fleet, setFleet] = useState<FleetMe | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    api.fleetMe().then(setFleet).catch(() => setFleet(null));
  }, []);
  useEffect(() => setMenuOpen(false), [location.pathname]);

  const nav = (
    <nav className="portal-nav" aria-label="Fleetportal">
      {NAV.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end}
          className={({ isActive }) => `portal-nav-item ${isActive ? 'active' : ''}`}>
          <span className="portal-nav-icon" aria-hidden="true">{item.icon}</span>
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="portal-shell">
      <aside className="portal-sidebar">
        <Brand />
        <div className="sidebar-badge"><span /> OSLO BETA</div>
        <div className="sidebar-rule" />
        {nav}
        <div className="sidebar-account">
          <div className="sidebar-account-kicker">INNLOGGET FLÅTE</div>
          <div className="sidebar-company">{fleet?.name || 'SNAR Fleet'}</div>
          {fleet?.org_number ? <div className="sidebar-org">Org.nr {fleet.org_number}</div> : null}
          <button className="sidebar-logout" onClick={logout}>Logg ut</button>
        </div>
      </aside>

      <div className="mobile-top">
        <Brand compact />
        <button className="mobile-menu-button" onClick={() => setMenuOpen((v) => !v)} aria-label="Åpne meny">•••</button>
      </div>
      {menuOpen ? (
        <div className="mobile-menu-backdrop" onClick={() => setMenuOpen(false)}>
          <div className="mobile-menu" onClick={(e) => e.stopPropagation()}>
            {nav}
            <div className="mobile-menu-company">
              <strong>{fleet?.name || 'SNAR Fleet'}</strong>
              {fleet?.org_number ? <span>Org.nr {fleet.org_number}</span> : null}
            </div>
            <button className="mobile-logout" onClick={logout}>Logg ut</button>
          </div>
        </div>
      ) : null}

      <main className="portal-main">
        <div className="portal-topbar" aria-hidden="true">
          <span>{fleet?.name || 'SNAR Fleet'}</span>
          <span>Partnerportal</span>
        </div>
        <Routes>
          <Route path="/" element={<OperationsDashboardPage />} />
          <Route path="/live" element={<FigmaLiveOpsPage />} />
          <Route path="/sjaforer" element={<DriversV2Page />} />
          <Route path="/sjaforer/:driverId" element={<Driver360Page />} />
          <Route path="/kjoretoy" element={<FigmaVehiclesPage />} />
          <Route path="/invitasjoner" element={<InvitationsPage />} />
          <Route path="/turer" element={<FigmaTripsPage />} />
          <Route path="/dokumenter" element={<FigmaDocumentsPage />} />
          <Route path="/okonomi" element={<FigmaFinancePage />} />
          <Route path="/meldinger" element={<SupportAiPage />} />
          <Route path="/bedrift" element={<FigmaSettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function SecurityGate() {
  const { user, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [setup, setSetup] = useState<any>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const res = await api.changePassword(current, next);
      if (res?.token) sessionStorage.setItem(TOKEN_KEY, res.token);
      window.location.reload();
    } catch (error) { setErr(apiError(error)); setBusy(false); }
  };

  const beginSetup = async () => {
    setBusy(true); setErr('');
    try { setSetup(await api.twofaSetup()); }
    catch (error) { setErr(apiError(error)); }
    finally { setBusy(false); }
  };

  const enable = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const res = await api.twofaEnable(code.trim()); if (Array.isArray(res?.backup_codes) && res.backup_codes.length) { setBackupCodes(res.backup_codes); setBusy(false); } else window.location.reload(); }
    catch (error) { setErr(apiError(error)); setBusy(false); }
  };

  return (
    <div className="auth-simple">
      <Brand />
      <div className="auth-simple-card">
        <div className="login-card-kicker">SNAR FLEET</div>
        {err ? <div role="alert" className="error-box">{err}</div> : null}
        {user?.must_reset_password ? (
          <form onSubmit={changePassword}>
            <h1>Bytt passord</h1>
            <p>Det midlertidige passordet må byttes før du får tilgang til portalen.</p>
            <input type="password" autoComplete="current-password" placeholder="Nåværende passord" value={current} onChange={(e) => setCurrent(e.target.value)} required />
            <input type="password" autoComplete="new-password" placeholder="Nytt passord (minst 12 tegn)" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} />
            <button className="primary-button" disabled={busy}>{busy ? 'Lagrer…' : 'Bytt passord'}</button>
          </form>
        ) : (
          <>
            <h1>Aktiver tofaktor</h1>
            <p>Tofaktor er obligatorisk for løyvehavere. Skann QR-koden med en autentiseringsapp og bekreft med engangskoden.</p>
            {backupCodes.length ? (
              <div>
                <p><strong>Lagre reservekodene dine nå.</strong> De vises kun én gang og er eneste vei inn hvis du mister autentiseringsappen.</p>
                <ul>{backupCodes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
                <button className="primary-button" onClick={() => window.location.reload()}>Jeg har lagret kodene</button>
              </div>
            ) : setup ? (
              <form onSubmit={enable}>
                {setup.qr ? <img src={setup.qr} alt="QR-kode for tofaktor" width={180} height={180} /> : null}
                <p>Manuell nøkkel: <code>{setup.secret}</code></p>
                <input inputMode="numeric" autoComplete="one-time-code" placeholder="Engangskode" value={code} onChange={(e) => setCode(e.target.value)} required />
                <button className="primary-button" disabled={busy}>{busy ? 'Aktiverer…' : 'Aktiver tofaktor'}</button>
              </form>
            ) : (
              <button className="primary-button" disabled={busy} onClick={beginSetup}>{busy ? 'Klargjør…' : 'Sett opp tofaktor'}</button>
            )}
          </>
        )}
        <button className="text-link" onClick={logout}>Logg ut</button>
      </div>
    </div>
  );
}

export default function App() {
  const { user } = useAuth();
  const location = useLocation();

  if (location.pathname.startsWith('/driver-signup/')) {
    return <Routes><Route path="/driver-signup/:token" element={<DriverSignup />} /><Route path="*" element={<Navigate to="/login" replace />} /></Routes>;
  }

  if (user === undefined) return <div className="full-loader"><div className="spinner" /></div>;

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<SnarLoginPage />} />
        <Route path="/glemt-passord" element={<SnarForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<SnarResetPasswordPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (user.must_reset_password || !user.totp_enabled) return <SecurityGate />;
  return <PortalShell key={JSON.stringify([user.id ?? user.email, user.fleet_id])} />;
}
