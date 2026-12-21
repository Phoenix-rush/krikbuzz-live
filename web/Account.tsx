import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, ArrowRight, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import type { PublicUser, Session } from '../shared/contracts.js';
import { api, authKey, problem, ApiError } from './api.js';

type Props = { user: PublicUser | null; setUser: (user: PublicUser | null) => void };
export function Account({ user, setUser }: Props) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(!!sessionStorage.getItem(authKey));
  useEffect(() => {
    const token = sessionStorage.getItem(authKey);
    if (!token) return;
    let active = true;
    api<{ user: PublicUser }>('/auth/me', { headers: { Authorization: 'Bearer ' + token } })
      .then(({ user }) => {
        if (active) setUser(user);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) {
          sessionStorage.removeItem(authKey);
          setError('Session expired. Sign in again.');
        } else setError(problem(e));
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [setUser]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const session = await api<Session>(signup ? '/auth/signup' : '/auth/login', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      });
      sessionStorage.setItem(authKey, session.token);
      setUser(session.user);
      setRevealed(false);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  function logout() {
    sessionStorage.removeItem(authKey);
    setUser(null);
    setError('');
    setSignup(false);
  }
  if (restoring) return <p role="status">Checking your session…</p>;
  if (user)
    return (
      <div className="signed">
        <div className="avatar" aria-hidden="true">
          {user.name.slice(0, 1).toUpperCase()}
        </div>
        <h2>Hi, {user.name}</h2>
        <p>{user.email}</p>
        <div className="flex items-center justify-center gap-2 font-bold">
          <ShieldCheck size={18} />
          {user.role === 'admin' ? 'Admin account' : 'Fan account'}
        </div>
        <button className="submit" onClick={logout}>
          Sign out <LogOut size={17} />
        </button>
      </div>
    );
  return (
    <>
      <div className="flex items-center gap-2.5">
        <UserRound size={21} aria-hidden="true" />
        <h2>Fan account</h2>
      </div>
      <div className="account-modes" role="group" aria-label="Account action">
        {['Sign in', 'Sign up'].map((label, i) => (
          <button
            key={label}
            disabled={busy}
            aria-pressed={signup === !!i}
            onClick={() => {
              setSignup(!!i);
              setError('');
              setRevealed(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <form onSubmit={submit} aria-busy={busy}>
        {signup && (
          <label>
            Display name
            <input
              name="name"
              required
              maxLength={50}
              autoComplete="nickname"
              placeholder="Your name"
            />
          </label>
        )}
        <label>
          Email
          <input
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </label>
        <label htmlFor="password">Password</label>
        <div className="password">
          <input
            id="password"
            name="password"
            type={revealed ? 'text' : 'password'}
            minLength={8}
            maxLength={128}
            required
            autoComplete={signup ? 'new-password' : 'current-password'}
            placeholder={signup ? 'At least 8 characters' : 'Your password'}
          />
          <button
            type="button"
            aria-label={revealed ? 'Hide password' : 'Show password'}
            onClick={() => setRevealed(!revealed)}
          >
            {revealed ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="submit" disabled={busy}>
          {busy ? 'One moment…' : signup ? 'Create account' : 'Sign in'}
          <ArrowRight size={18} />
        </button>
      </form>
    </>
  );
}
