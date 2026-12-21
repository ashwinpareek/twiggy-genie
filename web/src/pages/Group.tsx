import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, inr, ALLERGENS, DIETS, allergenLabel } from '../api';
import { Logo } from '../components/Logo';
import './forms.css';
import './group.css';

// Friends open the host's link, say who they are and what they can't eat,
// and add dishes. The server checks every dish against the friend's profile.
export default function Group() {
  const { code = '' } = useParams();
  const [me, setMe] = useState(() => JSON.parse(localStorage.getItem('tw_friend') ?? 'null') as { name: string; diet: string; allergens: string[] } | null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  async function load() {
    try {
      const q = me ? `?diet=${me.diet}&allergens=${me.allergens.join(',')}` : '';
      setData(await api(`/api/group/${code}${q}`));
    } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, [code, me]);

  async function add(dish: any) {
    try {
      await api(`/api/group/${code}/items`, { method: 'POST', json: { ...me, dish_id: dish.id, quantity: 1 } });
      setToast(`Added ${dish.name}`);
      setTimeout(() => setToast(''), 1800);
      load();
    } catch (e: any) { setToast(e.message); setTimeout(() => setToast(''), 3200); }
  }

  if (error) return <div className="grp"><Link to="/"><Logo /></Link><h1>{error}</h1><p>Ask your friend for a fresh link.</p></div>;
  if (!data) return <div className="grp" />;
  if (!me) return <Join host={data.host} restaurant={data.restaurant.name} onJoin={(p) => { localStorage.setItem('tw_friend', JSON.stringify(p)); setMe(p); }} />;

  return (
    <div className="grp">
      <Link to="/" className="grp-logo"><Logo sub="group order" /></Link>
      <header className="grp-head">
        <h1>{data.host}’s order from {data.restaurant.name}</h1>
        <p>Adding as <b>{me.name}</b> · {DIETS.find((d) => d.id === me.diet)?.label}{me.allergens.length ? ` · no ${me.allergens.map(allergenLabel).join(', ')}` : ''} · <button className="linkish" onClick={() => { localStorage.removeItem('tw_friend'); setMe(null); }}>change</button></p>
        <p className="g-dim">{data.dishes.length} dishes fit you. {data.hidden_for_you} hidden by your diet or allergies. {data.host} reviews and places the order.</p>
      </header>
      <div className="grp-grid">
        <ul className="grp-menu">
          {data.dishes.map((d: any) => (
            <li key={d.id}>
              <span className={`vmark ${d.diet}`} aria-label={d.diet} />
              <div><b>{d.name}</b><span className="g-dim">{d.spice} · {d.allergens.length ? d.allergens.map(allergenLabel).join(', ') : 'no listed allergens'}</span></div>
              <span>{inr(d.price_rupees)}</span>
              <button className="btn small ghost" onClick={() => add(d)}>Add</button>
            </li>
          ))}
        </ul>
        <aside className="receipt grp-cart">
          <div className="rc-head"><b>SHARED CART</b><span className="rc-dim">{data.restaurant.name}</span></div>
          {data.cart.empty ? <p className="rc-dim">Nothing yet.</p> : data.cart.items.map((it: any) => (
            <div className="rc-row" key={it.dish_id}><span>{it.qty} × {it.name} <span className="rc-dim">{it.added_by ? `· ${it.added_by}` : `· ${data.host}`}</span></span><span>{inr(it.line_total_rupees)}</span></div>
          ))}
          {!data.cart.empty && <><div className="rc-rule" /><div className="rc-row rc-total"><span>Total</span><span>{inr(data.cart.total_rupees)}</span></div></>}
        </aside>
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function Join({ host, restaurant, onJoin }: { host: string; restaurant: string; onJoin: (p: { name: string; diet: string; allergens: string[] }) => void }) {
  const [name, setName] = useState('');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={(e) => { e.preventDefault(); onJoin({ name, diet, allergens }); }}>
        <h1>{host} is ordering from {restaurant}.</h1>
        <p className="auth-sub">Add what you’d like. Tell us what you can’t eat and we’ll only show dishes that are safe for you.</p>
        <label className="field"><span>Your name</span><input required maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <fieldset className="pf-group"><legend>Diet</legend>
          <div className="seg">{DIETS.map((d) => <label key={d.id} className={diet === d.id ? 'on' : ''}><input type="radio" name="d" checked={diet === d.id} onChange={() => setDiet(d.id)} />{d.label}</label>)}</div>
        </fieldset>
        <fieldset className="pf-group"><legend>Allergies</legend>
          <div className="chips">{ALLERGENS.map((a) => { const on = allergens.includes(a); return <label key={a} className={on ? 'on' : ''}><input type="checkbox" checked={on} onChange={() => setAllergens(on ? allergens.filter((x) => x !== a) : [...allergens, a])} />{allergenLabel(a)}</label>; })}</div>
        </fieldset>
        <button className="btn">See the menu</button>
      </form>
    </div>
  );
}
