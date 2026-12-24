import { dispatchFan } from './fanChannel.js';
import { useEffect, useRef, useState } from 'react';
import { advance, type BallEvent, type ScoreView } from '../shared/cricket.js';
import type { Fixture } from '../shared/contracts.js';

export function applyBall(
  before: ScoreView,
  event: BallEvent,
  match: Pick<Fixture, 'id' | 'oversPerSide'>,
) {
  if (
    event.type !== 'ball' ||
    event.matchId !== match.id ||
    !Number.isSafeInteger(event.seq) ||
    event.seq < 1 ||
    !Number.isFinite(Date.parse(event.createdAt))
  )
    throw Error('Invalid delivery');
  if (event.seq <= before.seq) return before;
  if (event.seq !== before.seq + 1) throw Error('Missing delivery');
  const { state, ball } = advance(before.state, event.outcome, match.oversPerSide);
  for (const key of Object.keys(ball) as (keyof typeof ball)[]) {
    if (event[key] !== ball[key]) throw Error('Score differs from the server');
  }
  return {
    state,
    seq: event.seq,
    lastBallAt: event.createdAt,
    recent: [event, ...before.recent].slice(0, 24),
  };
}

type Status = 'connecting' | 'syncing' | 'live' | 'offline' | 'retrying' | 'delayed' | 'fallback';
interface Feed {
  data: ScoreView | null;
  status: Status;
  liveSeq: number | null;
}
const empty: Feed = { data: null, status: 'connecting', liveSeq: null };

// Mount once in the component that owns the score. Children share a single cursor.
export function useLiveMatch({ id, oversPerSide }: Pick<Fixture, 'id' | 'oversPerSide'>) {
  const [feed, setFeed] = useState<Feed>(empty);
  useEffect(() => {
    dispatchFan({ type: 'score', matchId: id, data: feed.data, status: feed.status });
  }, [id, feed]);
  const retryAction = useRef<() => void>(() => {});
  useEffect(() => {
    const path = '/api/matches/' + encodeURIComponent(id);
    let current: ScoreView | null = null;
    let generation = 0,
      failures = 0;
    let reconnect: number | undefined, watchdog: number | undefined;
    let socket: WebSocket | undefined;
    let controller: AbortController | undefined;
    let stale = false,
      backup = false;
    function show(status: Status, liveSeq: number | null = null) {
      setFeed({ data: current, status, liveSeq });
    }
    function reset() {
      generation++;
      window.clearTimeout(reconnect);
      window.clearTimeout(watchdog);
      controller?.abort();
      socket?.close();
      socket = undefined;
    }
    function retry() {
      reset();
      if (!navigator.onLine) return show('offline');
      show(backup ? 'fallback' : stale ? 'delayed' : 'retrying');
      const timeout = Math.min(5000, 350 * 2 ** Math.min(4, failures++));
      reconnect = window.setTimeout(start, timeout * (0.8 + Math.random() * 0.4));
    }
    function watch() {
      window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        stale = true;
        retry();
      }, 6500);
    }
    async function start() {
      reset();
      const token = generation;
      if (!navigator.onLine) return show('offline');
      const abort = (controller = new AbortController());
      async function get<T>(suffix: string): Promise<T> {
        const response = await fetch(path + suffix, {
          cache: 'no-store',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]),
        });
        if (!response.ok) throw Error('Cannot read match');
        return response.json() as Promise<T>;
      }
      try {
        // A reconnect snapshot is only a replay boundary. Never jump the cursor
        // over deliveries that were committed while this tab was disconnected.
        const head = await get<ScoreView>('/score');
        if (token !== generation) return;
        if (!current) current = head;
        backup = false;
        const boundary = head.seq;
        if (failures >= 2 && current.seq < boundary) {
          const history = await get<{ balls: BallEvent[] }>('/balls?since=' + current.seq);
          if (token !== generation) return;
          for (const event of history.balls)
            current = applyBall(current, event, { id, oversPerSide });
          backup = true;
          show('fallback');
        } else show(current.seq < boundary ? 'syncing' : stale ? 'delayed' : 'connecting');
        const url = new URL('/ws', window.location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        url.searchParams.set('matchId', id);
        url.searchParams.set('fans', '1');
        url.searchParams.set('since', String(current.seq));
        const ws = (socket = new WebSocket(url));
        watch();
        ws.onopen = () => {
          if (token === generation && current)
            show(current.seq < boundary ? 'syncing' : stale ? 'delayed' : 'live');
        };
        ws.onmessage = (message) => {
          if (token !== generation || !current) return;
          try {
            const event = JSON.parse(message.data);
            if (event?.matchId === id && (event.type === 'chat' || event.type === 'leaderboard')) {
              dispatchFan(event);
              return;
            }
            if (event?.type !== 'ball') return;
            const next = applyBall(current, event, { id, oversPerSide });
            if (next === current) return;
            current = next;
            failures = 0;
            backup = false;
            stale = false;
            watch();
            show(next.seq < boundary ? 'syncing' : 'live', next.seq > boundary ? next.seq : null);
          } catch {
            retry();
          }
        };
        ws.onerror = () => {
          if (token === generation) retry();
        };
        ws.onclose = () => {
          if (token === generation) retry();
        };
      } catch {
        if (token === generation) {
          backup = false;
          retry();
        }
      }
    }
    function offline() {
      reset();
      show('offline');
    }
    retryAction.current = start;
    window.addEventListener('online', start);
    window.addEventListener('offline', offline);
    setFeed(empty);
    void start();
    return () => {
      window.removeEventListener('online', start);
      window.removeEventListener('offline', offline);
      retryAction.current = () => {};
      reset();
    };
  }, [id, oversPerSide]);
  return {
    ...feed,
    offline: ['offline', 'retrying', 'syncing', 'connecting'].includes(feed.status),
    stalled: feed.status === 'delayed' || feed.status === 'fallback',
    retry: () => retryAction.current(),
  };
}
