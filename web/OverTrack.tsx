import type { BallEvent, State } from '../shared/cricket.js';
import {
  buildCurrentOver,
  classifyOutcome,
  deliveryAriaLabel,
  formatBallsRemaining,
  formatOverRuns,
} from './scoreHelpers.js';

interface OverTrackProps {
  recent: BallEvent[];
  state: State;
  latestSeq: number;
  animatedSeq: number | null;
}

export function OverTrack({ recent, state, latestSeq, animatedSeq }: OverTrackProps) {
  const summary = buildCurrentOver(recent, state);
  const remaining = 6 - summary.legalCount;

  return (
    <div className="kb-over-box" aria-label={`Over ${summary.overNumber} progress`}>
      <div className="kb-over-head">
        <div className="kb-over-title">
          <strong>Over {summary.overNumber}</strong>
          <span className="kb-over-legal">{formatBallsRemaining(remaining)}</span>
        </div>
        <div className="kb-over-meta">
          <span className="kb-over-runs">{formatOverRuns(summary.overRuns)}</span>
          <span className="kb-id">#{latestSeq}</span>
        </div>
      </div>

      <div className="kb-over-row">
        <ol className="kb-legal-slots" aria-label={`Over ${summary.overNumber} legal deliveries`}>
          {summary.legalSlots.map((ball, index) => {
            if (!ball) {
              return (
                <li key={`empty-${index}`} className="kb-slot-item">
                  <span
                    className="kb-chip kb-chip-empty"
                    aria-label={`Ball ${index + 1}, remaining`}
                  />
                </li>
              );
            }
            const kind = classifyOutcome(ball.outcome);
            const animate = animatedSeq === ball.seq;
            return (
              <li key={ball.seq} className="kb-slot-item">
                <span
                  className="kb-chip"
                  data-kind={kind}
                  data-latest={ball.seq === latestSeq ? 'true' : undefined}
                  data-animate={animate ? kind : undefined}
                  aria-label={deliveryAriaLabel(ball)}
                >
                  {ball.outcome}
                </span>
              </li>
            );
          })}
        </ol>

        {summary.extras.length > 0 && (
          <div className="kb-over-extras" aria-label="Extras in this over">
            <span className="kb-extras-label">Extras</span>
            {summary.extras.map((ball) => {
              const kind = classifyOutcome(ball.outcome);
              const animate = animatedSeq === ball.seq;
              return (
                <span
                  key={ball.seq}
                  className="kb-chip kb-chip-extra"
                  data-kind={kind}
                  data-latest={ball.seq === latestSeq ? 'true' : undefined}
                  data-animate={animate ? kind : undefined}
                  aria-label={deliveryAriaLabel(ball)}
                >
                  {ball.outcome}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
