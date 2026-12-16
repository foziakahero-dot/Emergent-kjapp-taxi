export type Offer = { vehicle_type: string; price: number; passenger_seats?: number; luggage_capacity?: number };
export type Pickup = { eta_min: number | null; distance_km: number };
export function badges(types: readonly string[], offers: Offer[] | undefined, pickups: Record<string, Pickup> | undefined, fresh: boolean) {
  const result: Record<string, string[]> = {};
  if (!fresh || !Array.isArray(offers)) return result;
  const priced = types.map(t => offers.find(o => o.vehicle_type === t))
    .filter((o): o is Offer => !!o && Number.isFinite(o.price) && o.price > 0);
  function mark(values: number[], label: string) {
    if (values.length < 2 || !values.every(v => Number.isFinite(v) && v > 0)) return;
    const min = Math.min(...values);
    if (values.every(v => v === min)) return;
    values.forEach((v,i) => { if (v === min) (result[priced[i].vehicle_type] ??= []).push(label); });
  }
  mark(priced.map(o => o.price), 'Lavest pris');
  mark(priced.map(o => pickups?.[o.vehicle_type]?.eta_min ?? NaN), 'Raskest');
  return result;
}
export function turn(frame: number) { return ((frame % 24) + 24) % 24; }
