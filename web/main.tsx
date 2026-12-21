import { StrictMode, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Rocket, Waves, Users, UserRound, MapPin, RefreshCw } from 'lucide-react';
import '@fontsource/barlow-condensed/latin-700.css';
import './styles.css';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import { Account } from './Account.js';
import { api, problem } from './api.js';
import { squads } from './squads.js';

function FixtureBanner({ match }: { match: Fixture }) {
  return (
    <section className="hero" aria-labelledby="fixture">
      <div className="eyebrow flex items-center gap-3">
        <span>Pre-match</span>T{match.oversPerSide} &nbsp; / &nbsp; Demo match
      </div>
      <h1 id="fixture">
        <span>{match.home}</span>
        <span className="vs">vs</span>
        <span>{match.away}</span>
      </h1>
      <div className="venue flex items-center gap-2">
        <MapPin size={17} aria-hidden="true" />
        {match.venue}
      </div>
    </section>
  );
}

function Squads({ match }: { match: Fixture }) {
  const [side, setSide] = useState<'home' | 'away'>('home');
  return (
    <section aria-labelledby="line-title" className="panel lineups">
      <div className="panel-title flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Users size={22} aria-hidden="true" />
          <h2 id="line-title">Playing XI</h2>
        </div>
        <span className="subtle">Batting order</span>
      </div>
      <div className="team-switch" role="group" aria-label="View team">
        {(['home', 'away'] as const).map((team) => {
          const Icon = team === 'home' ? Rocket : Waves;
          return (
            <button key={team} aria-pressed={team === side} onClick={() => setSide(team)}>
              <span className={'crest ' + team}>
                <Icon size={17} aria-hidden="true" />
              </span>
              {match[team]}
            </button>
          );
        })}
      </div>
      <ol aria-label={match[side] + ' batting order'} aria-live="polite">
        {squads[side].map(([name, role, captain], index) => (
          <li key={name}>
            <span className="number">{String(index + 1).padStart(2, '0')}</span>
            <strong>{name}</strong>
            {captain && (
              <span className="captain" aria-label="Captain" title="Captain">
                C
              </span>
            )}
            <span className="role">{role}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [match, setMatch] = useState<Fixture | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    api<{ matches: Fixture[] }>('/matches')
      .then(({ matches }) => {
        if (!active) return;
        const demo = matches.find((m) => m.id === 'demo');
        if (!demo) setError('No demo fixture is scheduled.');
        else setMatch(demo);
      })
      .catch((e) => {
        if (active) setError(problem(e));
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  return (
    <>
      <a className="skip" href="#content">
        Skip to match
      </a>
      <header>
        <nav className="wrap flex items-center justify-between" aria-label="Main navigation">
          <a href="#content" className="brand">
            <img src="/mark.svg" alt="" width="38" height="38" />
            Krikbuzz <span>Live</span>
          </a>
          <a href="#account" className="account-link">
            <UserRound size={17} aria-hidden="true" />
            <span>{user?.name || 'Fan account'}</span>
          </a>
        </nav>
      </header>
      <main className="wrap" id="content">
        {match ? (
          <FixtureBanner match={match} />
        ) : (
          <section className="hero status" role="status">
            {error ? (
              <>
                <p>{error}</p>
                <button onClick={() => retry((a) => a + 1)}>
                  <RefreshCw size={16} />
                  Try again
                </button>
              </>
            ) : (
              'Loading match…'
            )}
          </section>
        )}
        <div className="content-grid">
          {match ? (
            <Squads match={match} />
          ) : (
            <div className="panel loading">{error ? 'Squads unavailable.' : 'Loading squads…'}</div>
          )}
          <aside className="panel account" aria-label="Fan account" tabIndex={-1} id="account">
            <Account user={user} setUser={setUser} />
          </aside>
        </div>
      </main>
      <footer className="wrap">
        Krikbuzz Live <span>·</span> Fictional teams and players for the demo match
      </footer>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
