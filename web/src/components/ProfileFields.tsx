import { ALLERGENS, CITIES, DIETS, allergenLabel } from '../api';

export type ProfileDraft = { diet: string; allergens: string[]; city: string; budget: number; address?: string; name?: string };

export function ProfileFields({ value, onChange, withAddress = false }: { value: ProfileDraft; onChange: (v: ProfileDraft) => void; withAddress?: boolean }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="pf">
      <fieldset className="pf-group">
        <legend>Diet</legend>
        <div className="seg">
          {DIETS.map((d) => (
            <label key={d.id} className={value.diet === d.id ? 'on' : ''}>
              <input type="radio" name="diet" value={d.id} checked={value.diet === d.id} onChange={() => set({ diet: d.id })} />
              {d.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="pf-group">
        <legend>Allergies</legend>
        <div className="chips">
          {ALLERGENS.map((a) => {
            const on = value.allergens.includes(a);
            return (
              <label key={a} className={on ? 'on' : ''}>
                <input type="checkbox" checked={on} onChange={() => set({ allergens: on ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] })} />
                {allergenLabel(a)}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="pf-row">
        <label className="field">
          <span>City</span>
          <select value={value.city} onChange={(e) => set({ city: e.target.value })}>
            {CITIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Default budget (₹)</span>
          <input type="number" min={50} max={100000} step={50} value={value.budget} onChange={(e) => set({ budget: Number(e.target.value) })} />
        </label>
      </div>
      {withAddress && (
        <label className="field">
          <span>Delivery address</span>
          <input value={value.address ?? ''} onChange={(e) => set({ address: e.target.value })} placeholder="Flat, street, area" />
        </label>
      )}
    </div>
  );
}
