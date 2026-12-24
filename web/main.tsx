import { MatchStudio } from './MatchStudio.js';
import { FanZone } from './FanZone.js';
import { StrictMode, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { UserRound, RefreshCw } from 'lucide-react';
import '@fontsource/barlow-condensed/latin-700.css';
import './styles.css';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import type { State } from '../shared/cricket.js';
import { Account } from './Account.js';
import { LiveScore } from './LiveScore.js';
import { PlayingXI } from './PlayingXI.js';
import { api, problem } from './api.js';

function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [match, setMatch] = useState<Fixture | null>(null);
  const [matchState, setMatchState] = useState<State | null>(null);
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
          <LiveScore key={'score-' + match.id} match={match} onStateChange={setMatchState} />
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
        {match && <MatchStudio key={'studio-' + match.id} match={match} user={user} />}
        {match && <FanZone key={'fanzone-' + match.id} match={match} user={user} />}
        <div className="content-grid">
          {match ? (
            <PlayingXI match={match} matchState={matchState} />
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
