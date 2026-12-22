import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { BallEvent } from '../shared/cricket.js';
import { squads } from '../shared/squads.js';
import { classifyOutcome, formatDeliveryNumber, splitRecentDeliveries } from './scoreHelpers.js';

interface RecentDeliveriesProps {
  recent: BallEvent[];
  venue: string;
}

function DeliveryRow({ ball, isLatest }: { ball: BallEvent; isLatest: boolean }) {
  const batSide = ball.innings === 1 ? 'home' : 'away';
  const bowlSide = batSide === 'home' ? 'away' : 'home';
  const kind = classifyOutcome(ball.outcome);

  return (
    <li className="kb-entry" data-latest={isLatest ? 'true' : undefined}>
      <div className="kb-entry-meta">
        <span className="kb-entry-ov">
          Ov {formatDeliveryNumber(ball)}
          {!ball.legal && ' · Extra'}
        </span>
        <span className="kb-entry-seq">
          #{ball.seq} · G{ball.game} I{ball.innings}
        </span>
        {isLatest && <span className="kb-latest-pill">Latest</span>}
      </div>
      <div className="kb-entry-players">
        {squads[bowlSide][ball.bowler]?.[0]} to {squads[batSide][ball.batter]?.[0]}
      </div>
      <div className="kb-entry-result">
        <span className="kb-outcome-badge" data-kind={kind}>
          {ball.outcome}
        </span>
        <strong>
          {ball.score}/{ball.wickets}
        </strong>
      </div>
    </li>
  );
}

export function RecentDeliveries({ recent, venue }: RecentDeliveriesProps) {
  const [expanded, setExpanded] = useState(false);
  const { primary, overflow } = splitRecentDeliveries(recent, 5);
  const latestSeq = recent[0]?.seq;

  return (
    <section className="kb-feed" aria-label="Recent deliveries">
      <div className="kb-feed-head">
        <span className="kb-feed-title">Recent deliveries</span>
        <span className="kb-feed-venue">{venue}</span>
      </div>

      {recent.length === 0 ? (
        <p className="kb-feed-empty">Waiting for play to start.</p>
      ) : (
        <>
          <ol className="kb-entry-list" aria-label="Latest five deliveries">
            {primary.map((ball) => (
              <DeliveryRow key={ball.seq} ball={ball} isLatest={ball.seq === latestSeq} />
            ))}
          </ol>

          {overflow.length > 0 && (
            <div className="kb-feed-more">
              {expanded && (
                <ol className="kb-entry-list kb-entry-list-more" aria-label="Older deliveries">
                  {overflow.map((ball) => (
                    <DeliveryRow key={ball.seq} ball={ball} isLatest={false} />
                  ))}
                </ol>
              )}
              <button
                type="button"
                className="kb-view-more"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? (
                  <>
                    Show fewer <ChevronUp size={16} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    View more ({overflow.length} earlier){' '}
                    <ChevronDown size={16} aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
