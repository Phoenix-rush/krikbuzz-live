import { useState } from 'react';
import { Rocket, Waves, Users } from 'lucide-react';
import type { Fixture } from '../shared/contracts.js';
import type { State } from '../shared/cricket.js';
import { squads } from '../shared/squads.js';
import { getPlayerStatus } from './scoreHelpers.js';

interface PlayingXIProps {
  match: Fixture;
  matchState: State | null;
}

export function PlayingXI({ match, matchState }: PlayingXIProps) {
  const [side, setSide] = useState<'home' | 'away'>('home');
  const battingSide: 'home' | 'away' | null = matchState
    ? matchState.innings === 1
      ? 'home'
      : 'away'
    : null;

  return (
    <section aria-labelledby="line-title" className="panel lineups" data-side={side}>
      <div className="panel-title flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Users size={21} aria-hidden="true" />
          <h2 id="line-title">Playing XI</h2>
        </div>
        <span className="subtle">
          {battingSide === side ? 'Batting now' : battingSide ? 'Bowling now' : 'Batting order'}
        </span>
      </div>

      <div className="team-switch" role="group" aria-label="View team">
        {(['home', 'away'] as const).map((team) => {
          const Icon = team === 'home' ? Rocket : Waves;
          const isBatting = battingSide === team;
          return (
            <button
              key={team}
              type="button"
              data-team={team}
              aria-pressed={team === side}
              onClick={() => setSide(team)}
            >
              <span className={'crest ' + team}>
                <Icon size={16} aria-hidden="true" />
              </span>
              <span className="team-name">{match[team]}</span>
              {isBatting && <span className="team-bat-pill">Bat</span>}
            </button>
          );
        })}
      </div>

      <ol className="squad-list" aria-label={match[side] + ' playing eleven'}>
        {squads[side].map(([name, role, captain], index) => {
          const { status, statText } = getPlayerStatus(matchState, side, index);
          return (
            <li key={name} className="squad-row" data-status={status ?? undefined}>
              <span className="number">{String(index + 1).padStart(2, '0')}</span>
              <div className="player-main">
                <span className="player-name-line">
                  <strong>
                    {name}
                    {status === 'striker' && (
                      <span className="squad-striker-star" aria-hidden="true">
                        *
                      </span>
                    )}
                  </strong>
                  {captain && (
                    <span className="captain" aria-label="Captain" title="Captain">
                      C
                    </span>
                  )}
                  {status === 'striker' && (
                    <span className="player-badge striker" aria-label="On strike">
                      Batting
                    </span>
                  )}
                  {status === 'non-striker' && <span className="player-badge active">Not out</span>}
                  {status === 'out' && <span className="player-badge out">Out</span>}
                  {status === 'bowling' && <span className="player-badge bowling">Bowling</span>}
                </span>
                <span className="role-sub">{role}</span>
              </div>
              {statText ? (
                <span className="player-stat">{statText}</span>
              ) : (
                <span className="role">{role}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
