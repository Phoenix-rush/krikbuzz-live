import { useEffect, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import { overs, rate, type ScoreView } from '../shared/cricket.js';
import { squads } from '../shared/squads.js';
import { api, authKey, problem, ApiError } from './api.js';

const enabled = () =>
  Boolean(import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator);
let registration: Promise<ServiceWorkerRegistration> | undefined;
function register() {
  registration ??= navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready)
    .catch((e) => {
      registration = undefined;
      throw e;
    });
  return registration;
}
export function saveOffline(match: Fixture, view: ScoreView) {
  const last = view.recent[0];
  if (!last || !enabled() || match.id !== 'demo') return;
  const s = view.state;
  const side = s.innings === 1 ? 'home' : 'away';
  const players = [s.striker, s.partner].map(
    (i) => squads[side][i]?.[0] + ' ' + s.batting[i]?.runs + ' (' + s.batting[i]?.balls + ')',
  );
  const card = {
    type: 'scorecard',
    seq: view.seq,
    time: last.createdAt,
    teams: match[side] + ' vs ' + match[side === 'home' ? 'away' : 'home'],
    game: 'Game ' + s.game + ' · Innings ' + s.innings,
    score: s.score + '/' + s.wickets,
    rate:
      overs(s.legalBalls) +
      ' overs · CRR ' +
      rate(s.score, s.legalBalls).toFixed(2) +
      ' · Extras ' +
      s.extras +
      (s.target ? ' · Target ' + s.target : ''),
    bat:
      s.phase === 'playing'
        ? players.join('  /  ')
        : s.phase === 'complete'
          ? 'Game complete'
          : 'Innings break',
    trail: view.recent
      .filter((b) => b.game === s.game && b.innings === s.innings)
      .slice(0, 6)
      .reverse()
      .map((b) => b.outcome),
  };
  void register()
    .then((r) => r.active?.postMessage(card))
    .catch(() => {});
}

export function Alerts({ path, user }: { path: string; user: PublicUser | null }) {
  const [message, setMessage] = useState(''),
    [on, setOn] = useState(false),
    [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const can = enabled() && 'PushManager' in window && 'Notification' in window;
  useEffect(() => {
    let active = true;
    if (!can) return;
    void Promise.all([
      api<{ publicKey: string | null }>(path + '/alerts'),
      register().then((r) => r.pushManager.getSubscription()),
    ])
      .then(([settings, sub]) => {
        if (active) {
          setKey(settings.publicKey);
          setOn(Boolean(sub));
        }
      })
      .catch(() => {
        if (active) setMessage('Alerts are unavailable.');
      });
    return () => {
      active = false;
    };
  }, [path, can]);
  async function change() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    let created: PushSubscription | undefined;
    try {
      if (!on && !user) {
        setMessage('Sign in to enable wicket alerts.');
        return;
      }
      if (!on && !key) {
        setMessage('Wicket alerts are unavailable on this server.');
        return;
      }
      if (!on && (await Notification.requestPermission()) !== 'granted') {
        setMessage('Notifications need browser permission.');
        return;
      }
      const r = await register();
      const existing = await r.pushManager.getSubscription();
      const headers = {
        Authorization: 'Bearer ' + sessionStorage.getItem(authKey),
        'Content-Type': 'application/json',
      };
      if (on) {
        if (existing) {
          await existing.unsubscribe();
          if (user)
            await api(path + '/alerts', {
              method: 'DELETE',
              headers,
              body: JSON.stringify({ endpoint: existing.endpoint }),
            }).catch(() => {});
        }
        setOn(false);
        setMessage('Wicket alerts off.');
      } else {
        const sub =
          existing ??
          (created = await r.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key!,
          }));
        await api(path + '/alerts', {
          method: 'POST',
          headers,
          body: JSON.stringify({ endpoint: sub.endpoint, keys: sub.toJSON().keys }),
        });
        setOn(true);
        setMessage('Wicket alerts on for this device.');
      }
    } catch (e) {
      await created?.unsubscribe().catch(() => {});
      setMessage(e instanceof ApiError ? problem(e) : 'Check notification settings and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ks-alerts">
      <button
        type="button"
        aria-pressed={on}
        onClick={change}
        disabled={busy || !can}
        title={
          can ? 'Toggle wicket notifications' : 'Use a compatible browser on the production build'
        }
      >
        {on ? <BellRing size={15} aria-hidden="true" /> : <Bell size={15} aria-hidden="true" />}
        {on ? 'Alerts on' : 'Wicket alerts'}
      </button>
      <span role="status">{message}</span>
    </div>
  );
}
