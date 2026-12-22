import { useEffect, useRef, useState } from 'react';
import { Rocket, Waves, RefreshCw, Sparkles } from 'lucide-react';
import { api } from './api.js';
import type { Fixture } from '../shared/contracts.js';
import { squads } from '../shared/squads.js';
import { overs, rate, type BallEvent, type ScoreView, type State } from '../shared/cricket.js';
import {
  classifyOutcome,
  deliveryHeadline,
  formatDeliveryNumber,
  getAnimatedOutcome,
  type AnimatedOutcome,
} from './scoreHelpers.js';
import { OverTrack } from './OverTrack.js';
import { RecentDeliveries } from './RecentDeliveries.js';
import './live.css';

interface LiveScoreProps {
  match: Fixture;
  onStateChange?: (state: State | null) => void;
}

function describeBall(ball: BallEvent): string {
  if (ball.outcome === 'W') return 'Bowled! Wicket falls';
  if (ball.outcome === 'Nb') return 'No ball · 1 extra · Free hit next';
  if (ball.outcome === 'Wd') return 'Wide · 1 extra';
  if (ball.outcome === '0') return 'Dot ball · No run';
  if (ball.outcome === '4') return 'Boundary four';
  if (ball.outcome === '6') return 'Maximum six';
  return ball.runs === 1 ? 'Single taken' : `${ball.runs} runs taken`;
}

export function LiveScore({ match, onStateChange }: LiveScoreProps) {
  const [data, setData] = useState<ScoreView | null>(null);
  const [offline, setOffline] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [animated, setAnimated] = useState<{ seq: number; outcome: AnimatedOutcome } | null>(null);

  const initialSeqRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let animTimer: number | undefined;
    let lastSeq = -1;
    let lastProgress = performance.now();

    async function refresh() {
      try {
        const score = await api<ScoreView>('/matches/' + encodeURIComponent(match.id) + '/score');
        if (!active) return;

        if (score.seq > lastSeq) {
          const previousSeq = initialSeqRef.current;
          initialSeqRef.current = score.seq;
          lastSeq = score.seq;
          lastProgress = performance.now();

          setData((previous) => (previous && score.seq < previous.seq ? previous : score));
          onStateChange?.(score.state);

          const animOutcome = getAnimatedOutcome(previousSeq, score.seq, score.recent[0]);
          if (animOutcome) {
            window.clearTimeout(animTimer);
            setAnimated({ seq: score.seq, outcome: animOutcome });
            animTimer = window.setTimeout(() => {
              if (active) setAnimated(null);
            }, 1800);
          }
        }

        const nextStalled = performance.now() - lastProgress > 6500;
        setStalled((prev) => (prev === nextStalled ? prev : nextStalled));
        setOffline((prev) => (prev ? false : prev));
      } catch {
        if (active) setOffline((prev) => (prev ? prev : true));
      } finally {
        if (active) timer = window.setTimeout(refresh, 1000);
      }
    }

    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearTimeout(animTimer);
    };
  }, [match.id, attempt, onStateChange]);

  const retryButton = (
    <button type="button" className="kb-retry-btn" onClick={() => setAttempt((n) => n + 1)}>
      <RefreshCw size={14} aria-hidden="true" />
      Retry
    </button>
  );

  if (!data) {
    return (
      <section className="kb-board kb-board-loading" role="status">
        {offline ? (
          <span className="kb-loading-msg">Can't reach the scoreboard. {retryButton}</span>
        ) : (
          <span className="kb-loading-msg">Loading live scoreboard…</span>
        )}
      </section>
    );
  }

  const s = data.state;
  const side: 'home' | 'away' = s.innings === 1 ? 'home' : 'away';
  const opposition: 'home' | 'away' = side === 'home' ? 'away' : 'home';
  const BattingIcon = side === 'home' ? Rocket : Waves;
  const last = data.recent[0];
  const left = match.oversPerSide * 6 - s.legalBalls;
  const required = (s.target ?? 0) - s.score;

  const status = offline
    ? 'Reconnecting'
    : stalled
      ? 'Updates delayed'
      : !last
        ? 'Waiting for first ball'
        : s.phase === 'interval'
          ? 'Innings break'
          : s.phase === 'complete'
            ? 'Result'
            : 'Live';

  const statusKind = offline
    ? 'offline'
    : stalled
      ? 'stalled'
      : status === 'Live'
        ? 'live'
        : 'neutral';

  const summary =
    s.phase === 'interval'
      ? `${match.away} need ${s.score + 1} to win`
      : s.phase === 'complete'
        ? required <= 0
          ? `${match.away} won by ${10 - s.wickets} ${10 - s.wickets === 1 ? 'wicket' : 'wickets'}`
          : required === 1
            ? 'Match tied'
            : `${match.home} won by ${required - 1} ${required === 2 ? 'run' : 'runs'}`
        : s.target === null
          ? 'First innings · Setting target'
          : `Target ${s.target} · Need ${required} from ${left} ${left === 1 ? 'ball' : 'balls'}`;

  const bowler = 10 - (Math.floor(s.legalBalls / 6) % 5);
  const figures = s.bowling[bowler];
  const format = (n: number) => n.toFixed(2);
  const activeAnimation = last && animated?.seq === last.seq ? animated.outcome : null;

  const lastBatSide = last ? (last.innings === 1 ? 'home' : 'away') : side;
  const lastBowlSide = lastBatSide === 'home' ? 'away' : 'home';

  return (
    <section className="kb-board" data-side={side} aria-label="Live demo scoreboard">
      <div className="kb-top">
        <div className="kb-top-left">
          {statusKind === 'live' ? (
            <span className="kb-live-badge" role="status">
              <span className="kb-live-dot" aria-hidden="true" />
              LIVE
            </span>
          ) : (
            <span className="kb-status-badge" data-kind={statusKind} role="status">
              {status}
            </span>
          )}
          <span className="kb-match-meta">
            Demo · T{match.oversPerSide} · Game {s.game} · Innings {s.innings}
          </span>
        </div>
        {(offline || stalled) && retryButton}
      </div>

      <div className="kb-hero-split">
        <div className="kb-score-primary">
          <div className="kb-team-title">
            <span className={`kb-team-crest ${side}`} aria-hidden="true">
              <BattingIcon size={18} />
            </span>
            <h1>
              {match[side]} <small>vs {match[opposition]}</small>
            </h1>
          </div>

          <div className="kb-line" aria-live="polite" aria-atomic="true">
            <b>
              {s.score}/{s.wickets}
            </b>
            <div className="kb-line-metrics">
              <span className="kb-metric-pill">{overs(s.legalBalls)} overs</span>
              <span className="kb-metric-pill">CRR {format(rate(s.score, s.legalBalls))}</span>
              <span className="kb-metric-pill">Extras {s.extras}</span>
            </div>
          </div>

          <p className="kb-summary">
            <span>{summary}</span>
            {s.phase === 'playing' && s.target !== null && left > 0 && (
              <span className="kb-summary-rrr"> · RRR {format(rate(required, left))}</span>
            )}
            {s.phase === 'playing' && s.freeHit && (
              <span className="kb-freehit-pill">FREE HIT</span>
            )}
          </p>
        </div>

        <aside
          className="kb-latest-card"
          data-kind={last ? classifyOutcome(last.outcome) : 'neutral'}
          data-animate={activeAnimation ?? undefined}
          aria-label="Latest delivery highlight"
        >
          {last ? (
            <>
              <div className="kb-latest-head">
                <span className="kb-latest-kicker">
                  <Sparkles size={13} aria-hidden="true" />
                  Latest delivery
                </span>
                <span className="kb-latest-seq">
                  Ov {formatDeliveryNumber(last)} · #{last.seq}
                </span>
              </div>
              <div className="kb-latest-body">
                <span className="kb-latest-badge" data-kind={classifyOutcome(last.outcome)}>
                  {last.outcome}
                </span>
                <div className="kb-latest-copy">
                  <strong>{deliveryHeadline(last.outcome)}</strong>
                  <span>{describeBall(last)}</span>
                </div>
              </div>
              <div className="kb-latest-matchup">
                {squads[lastBowlSide][last.bowler]?.[0]} to {squads[lastBatSide][last.batter]?.[0]}
              </div>
            </>
          ) : (
            <div className="kb-latest-empty">
              <span className="kb-latest-kicker">Latest delivery</span>
              <strong>Waiting for first ball</strong>
              <span>Deliveries stream automatically every few seconds.</span>
            </div>
          )}
        </aside>
      </div>

      {s.phase === 'playing' && (
        <div className="kb-duel">
          {[s.striker, s.partner].map((i) => {
            const p = s.batting[i];
            const onStrike = i === s.striker;
            return (
              p && (
                <div key={i} className="kb-duel-card" data-striker={onStrike ? 'true' : undefined}>
                  <small>{onStrike ? 'On strike' : 'Non-striker'}</small>
                  <strong>
                    {squads[side][i]?.[0]}
                    {onStrike && (
                      <span className="kb-striker-star" aria-label="on strike">
                        *
                      </span>
                    )}{' '}
                    · {p.runs} ({p.balls})
                  </strong>
                  <span>SR {p.balls ? format((100 * p.runs) / p.balls) : '—'}</span>
                </div>
              )
            );
          })}
          {figures && (
            <div className="kb-duel-card kb-duel-bowler">
              <small>
                {s.legalBalls > 0 && s.legalBalls % 6 === 0 ? 'Next bowler' : 'Bowling'}
              </small>
              <strong>
                {squads[opposition][bowler]?.[0]} · {figures.wickets}/{figures.conceded}
              </strong>
              <span>
                {overs(figures.bowled)} ov · Econ{' '}
                {figures.bowled ? format(rate(figures.conceded, figures.bowled)) : '—'}
              </span>
            </div>
          )}
        </div>
      )}

      {last && (
        <OverTrack
          recent={data.recent}
          state={s}
          latestSeq={last.seq}
          animatedSeq={activeAnimation ? last.seq : null}
        />
      )}

      <RecentDeliveries recent={data.recent} venue={match.venue} />
    </section>
  );
}
