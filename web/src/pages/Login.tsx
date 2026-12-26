import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Logo } from '../components/Logo';
import { ProfileFields, type ProfileDraft } from '../components/ProfileFields';
import { TableArt } from '../components/TableArt';
import './forms.css';

export default function Login() {
  const nav = useNavigate();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<ProfileDraft>({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500, address: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (mode === 'in') await api('/api/auth/login', { method: 'POST', json: { email, password } });
      else await api('/api/auth/signup', { method: 'POST', json: { email, password, name, ...profile, address: profile.address || undefined } });
      nav('/genie');
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="auth split">
      <Link to="/" className="auth-logo" aria-label="Twiggy home"><Logo sub="genie" /></Link>
      <TableArt>Every dish is checked against your diet and allergies before it reaches your cart.</TableArt>
      <form className="auth-card" onSubmit={submit}>
        <h1>{mode === 'in' ? 'Welcome back.' : 'Set up your table.'}</h1>
        <p className="auth-sub">{mode === 'in' ? 'Sign in to pick up your chats, cart and orders.' : 'Your diet and allergies are enforced on every order, by Genie and by any assistant you connect.'}</p>
        {mode === 'up' && (
          <label className="field"><span>Name</span><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        )}
        <label className="field"><span>Email</span><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        <label className="field"><span>Password</span><input required type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></label>
        {mode === 'up' && <ProfileFields value={profile} onChange={setProfile} withAddress />}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn" disabled={busy}>{busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
        <p className="auth-switch">
          {mode === 'in' ? <>New to Twiggy? <button type="button" onClick={() => setMode('up')}>Create an account</button></> : <>Have an account? <button type="button" onClick={() => setMode('in')}>Sign in</button></>}
        </p>
      </form>
    </div>
  );
}
