import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import type { ScoreView } from '../shared/cricket.js';
import type { FanPost, RankRow } from '../shared/fans.js';
import { api } from './api.js';
import { listenFans } from './fanChannel.js';
import { Predictions } from './Predictions.js';
import { FanChat } from './FanChat.js';
import './fans.css';

type Board = { seq: number; leaderboard: RankRow[] };
type History = { messages: FanPost[]; moderation: 'gemini' | 'local' };
function merge(old: FanPost[], incoming: FanPost[]) {
  const map = new Map(old.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.id - b.id).slice(-50);
}
function Leaderboard({ rows, user }: { rows: RankRow[] | undefined; user: PublicUser | null }) {
  const [expanded, setExpanded] = useState(false);
  const me = rows?.find((r) => r.userId === user?.id);
  const visible = rows?.slice(0, expanded ? 100 : 3) ?? [];
  return (
    <section className="fz-rank" aria-label="Live leaderboard">
      <div className="fz-heading">
        <h2>
          <Trophy size={20} aria-hidden="true" />
          Leaderboard
        </h2>
        <small>{me ? 'Your rank #' + me.rank : 'All games'}</small>
      </div>
      {!rows ? (
        <p className="fz-hint">Loading standings…</p>
      ) : !rows.length ? (
        <p className="fz-hint">First rankings appear when a predicted over ends.</p>
      ) : (
        <ol>
          {visible.map((row) => (
            <li key={row.userId} data-me={row.userId === user?.id}>
              <span className="fz-rank-number">{row.rank}</span>
              <strong>
                <bdi>{row.name}</bdi>
                {row.userId === user?.id ? ' (you)' : ''}
              </strong>
              <span>{row.points} pts</span>
            </li>
          ))}
        </ol>
      )}
      {rows && rows.length > 3 && (
        <button
          className="fz-toggle"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show top 3' : 'See all ' + rows.length + ' fans'}
        </button>
      )}
    </section>
  );
}

export function FanZone({ match, user }: { match: Fixture; user: PublicUser | null }) {
  const path = '/matches/' + encodeURIComponent(match.id);
  const [board, setBoard] = useState<Board>();
  const [messages, setMessages] = useState<FanPost[]>([]);
  const [mode, setMode] = useState<History['moderation']>();
  const [issue, setIssue] = useState(false);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<ScoreView | null>(null);
  const [status, setStatus] = useState('connecting');
  const [settled, setSettled] = useState(-1);
  const live = status === 'live';
  function add(post: FanPost) {
    setMessages((old) => merge(old, [post]));
  }
  function update(value: Board) {
    setBoard((old) => (old && value.seq < old.seq ? old : value));
  }
  useEffect(
    () =>
      listenFans((event) => {
        if (event.matchId !== match.id) return;
        if (event.type === 'chat') add(event.message);
        if (event.type === 'leaderboard') {
          update(event);
          setSettled((previous) => Math.max(previous, event.seq));
        }
        if (event.type === 'score') {
          setData(event.data);
          setStatus(event.status);
        }
      }),
    [match.id],
  );

  useEffect(() => {
    let mounted = true,
      busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      const [chat, ranks] = await Promise.allSettled([
        api<History>(path + '/chat'),
        api<Board>(path + '/leaderboard'),
      ]);
      busy = false;
      if (!mounted) return;
      if (chat.status === 'fulfilled') {
        setMessages((old) => merge(old, chat.value.messages));
        setMode(chat.value.moderation);
      }
      if (ranks.status === 'fulfilled') update(ranks.value);
      setIssue(chat.status === 'rejected' || ranks.status === 'rejected');
    }
    void refresh();
    // Re-read snapshots on reconnect or when operating without a socket.
    const timer = live ? undefined : window.setInterval(refresh, 6500);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [path, live, reload]);

  return (
    <section className="fan-zone" aria-label="Fan zone">
      {issue && (
        <div className="fz-issue" role="status">
          Fan updates may be delayed.{' '}
          <button type="button" className="fz-toggle" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      <Predictions
        key={'pick-' + (user?.id ?? 'guest')}
        path={path}
        match={match}
        data={data}
        status={status}
        user={user}
        settled={settled}
      />
      <Leaderboard rows={board?.leaderboard} user={user} />
      <FanChat
        key={'chat-' + (user?.id ?? 'guest')}
        path={path}
        user={user}
        live={live}
        messages={messages}
        mode={mode}
        add={add}
      />
    </section>
  );
}
