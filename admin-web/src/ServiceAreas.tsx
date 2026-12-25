import React, { useEffect, useState } from 'react';
import { api, apiError } from './api';
import { Btn, Card, Empty, ErrorBanner, Loader, PageHead } from './ui';
import { useAuth } from './auth';

type ServiceArea = {
  id: string;
  name: string;
  polygon: [number, number][];
  active: boolean;
  created_at?: string;
  updated_at?: string;
};

// One "lng, lat" point per line (GeoJSON order), e.g. "10.70, 59.88".
const parsePolygon = (text: string): [number, number][] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[,\s]+/).filter(Boolean).map(Number);
      if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
        throw new Error(`Ugyldig koordinatlinje: «${line}» (bruk «lng, lat»)`);
      }
      return parts as [number, number];
    });

export default function ServiceAreas() {
  const { user } = useAuth();
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [enforced, setEnforced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [name, setName] = useState('');
  const [coords, setCoords] = useState('');
  const [active, setActive] = useState(true);

  const reload = async () => {
    const data = await api.serviceAreas();
    setAreas(data.items || data.service_areas || []);
    setEnforced(!!data.enforced);
  };

  useEffect(() => {
    reload()
      .catch((e) => setError(apiError(e)))
      .finally(() => setLoading(false));
  }, []);

  const create = async () => {
    setError(''); setMsg('');
    let polygon: [number, number][];
    try {
      polygon = parsePolygon(coords);
    } catch (e: any) {
      setError(e.message);
      return;
    }
    if (!name.trim() || polygon.length < 3) {
      setError('Oppgi navn og minst 3 koordinatpunkter (ett «lng, lat» per linje).');
      return;
    }
    setBusy(true);
    try {
      await api.createServiceArea({ name: name.trim(), polygon, active });
      setName(''); setCoords('');
      setMsg('Serviceområdet er opprettet og logget i revisjonsloggen.');
      await reload();
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleEnforcement = async () => {
    if (!window.confirm(enforced
      ? 'Slå AV håndheving av serviceområder?'
      : 'Slå PÅ håndheving? Henting utenfor aktive områder vil bli avvist.')) return;
    setBusy(true); setError('');
    try {
      await api.patchSettings({ features: { service_areas_enforced: !enforced } });
      await reload();
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (area: ServiceArea) => {
    setBusy(true); setError('');
    try {
      await api.updateServiceArea(area.id, { active: !area.active });
      await reload();
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (area: ServiceArea) => {
    if (!window.confirm(`Slette serviceområdet «${area.name}»?`)) return;
    setBusy(true); setError('');
    try {
      await api.deleteServiceArea(area.id);
      await reload();
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loader />;

  return (
    <>
      <PageHead
        title="Serviceområder"
        sub="Polygon-områder for henting. Håndheving er av som standard og slås på av superadmin i innstillingene (service_areas_enforced); uten aktive områder er bestillingsflyten uendret."
      />
      <ErrorBanner msg={error} />
      {msg ? <div className="ok-banner" style={{ marginBottom: 12 }}>{msg}</div> : null}
      <Card style={{ marginBottom: 16 }}>
        <div className="dim" style={{ fontSize: 12, marginBottom: user?.role === 'superadmin' ? 10 : 0 }}>
          Håndheving: <strong>{enforced ? 'PÅ — henting utenfor aktive områder avvises' : 'AV — områdene påvirker ikke bestilling'}</strong>
          {user?.role !== 'superadmin' ? ' (kun superadmin kan endre dette)' : ''}
        </div>
        {user?.role === 'superadmin' ? (
          <Btn variant={enforced ? 'danger' : 'primary'} disabled={busy} onClick={toggleEnforcement}>
            {enforced ? 'Slå av håndheving' : 'Slå på håndheving'}
          </Btn>
        ) : null}
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <div className="section-title">Nytt serviceområde</div>
        <div className="field">
          <label className="label">Navn</label>
          <input className="input" value={name} maxLength={120}
            onChange={(e) => setName(e.target.value)} placeholder="F.eks. Oslo sentrum" />
        </div>
        <div className="field">
          <label className="label">Koordinater (ett «lng, lat»-punkt per linje, minst 3)</label>
          <textarea className="input" rows={6} value={coords}
            onChange={(e) => setCoords(e.target.value)}
            placeholder={'10.70, 59.88\n10.82, 59.88\n10.82, 59.95\n10.70, 59.95'} />
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Aktivt område
        </label>
        <Btn variant="primary" disabled={busy} onClick={create}>Opprett område</Btn>
      </Card>

      {areas.length ? (
        <div className="tablewrap">
          <table>
            <thead>
              <tr><th>Navn</th><th>Status</th><th>Punkter</th><th>Polygon (lng, lat)</th><th /></tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <tr key={area.id}>
                  <td>{area.name}</td>
                  <td>{area.active ? 'Aktivt' : 'Inaktivt'}</td>
                  <td>{area.polygon?.length ?? 0}</td>
                  <td className="mono dim" style={{ fontSize: 11 }}>
                    {(area.polygon || []).map((p) => `${p[0]}, ${p[1]}`).join(' · ')}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Btn disabled={busy} onClick={() => toggle(area)}>
                        {area.active ? 'Deaktiver' : 'Aktiver'}
                      </Btn>
                      <Btn variant="danger" disabled={busy} onClick={() => remove(area)}>Slett</Btn>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="Ingen serviceområder ennå" sub="Opprett det første området over." />
      )}
    </>
  );
}
