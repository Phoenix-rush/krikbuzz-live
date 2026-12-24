import { useEffect, useState } from 'react';
import { Check, LockKeyhole, Crosshair } from 'lucide-react';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import type { ScoreView } from '../shared/cricket.js';
import {
  buckets,
  nextWindow,
  sameWindow,
  type Bucket,
  type PickRow,
  type WindowKey,
} from '../shared/fans.js';
import { api, authKey, problem } from './api.js';

const windowId = (w: WindowKey) => [w.game, w.innings, w.over].join('-');
const pretty = (bucket: Bucket) => bucket.replace('-', '–');
type Props = {
  match: Fixture;
  user: PublicUser | null;
  data: ScoreView | null;
  path: string;
  status: string;
  settled: number;
};
export function Predictions({ match, user, data, path, status, settled }: Props) {
  const last = data?.recent[0];
  const target = data ? nextWindow(last, match.oversPerSide) : null;
  const id = target ? windowId(target) : '';
  const [pick, setPick] = useState<{ id: string; bucket: Bucket } | null>(null);
  const [saved, setSaved] = useState<PickRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [retry, refresh] = useState(0);
  const connected = status === 'live' || status === 'fallback';
  const boundary = last ? windowId(last) : '';
  const completed = last?.overEnded || last?.phase !== 'playing' ? last?.seq : undefined;
  const [closed, setClosed] = useState(0);
  useEffect(() => {
    if (completed) setClosed(completed);
  }, [completed]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    api<{ predictions: PickRow[] }>(path + '/predictions', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem(authKey) },
    })
      .then((result) => {
        if (active) {
          setSaved(result.predictions);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(problem(e));
      });
    return () => {
      active = false;
    };
  }, [path, user, boundary, connected, retry, closed, settled]);
  useEffect(() => {
    setNotice('');
  }, [id]);
  const locked = target && saved.find((p) => sameWindow(p, target));
  const selected = locked?.bucket ?? (pick?.id === id ? pick.bucket : null);
  const playing = last && saved.find((p) => sameWindow(p, last) && p.points === null && !p.voided);
  const result = saved.find((p) => p.points !== null || p.voided);
  async function submit() {
    if (!target || !selected || busy || locked || !connected || !user) return;
    setBusy(true);
    setNotice('');
    try {
      const { prediction } = await api<{ prediction: PickRow }>(path + '/predictions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + sessionStorage.getItem(authKey),
          'X-Match-Game': String(target.game),
        },
        body: JSON.stringify({ innings: target.innings, over: target.over, bucket: selected }),
      });
      setSaved((old) => [prediction, ...old.filter((p) => !sameWindow(p, prediction))]);
      setPick(null);
    } catch (e) {
      setNotice(problem(e));
    } finally {
      setBusy(false);
      refresh((n) => n + 1);
    }
  }

  return (
    <section className="fz-predict" aria-label="Predict the next over">
      <div className="fz-kicker">
        <Crosshair size={17} aria-hidden="true" />
        Over prediction
      </div>
      {target ? (
        <>
          <h2>
            How many runs in over <span>{target.over}</span>?
          </h2>
          <p className="fz-sub">
            Game {target.game} · Innings {target.innings} ·{' '}
            {match[target.innings === 1 ? 'home' : 'away']}
          </p>
          <div className="fz-options" role="group" aria-label={'Runs in over ' + target.over}>
            {buckets.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={selected === b}
                disabled={Boolean(locked) || busy || !connected}
                onClick={() => {
                  setPick({ id, bucket: b });
                  setNotice('');
                }}
              >
                {pretty(b)} <small>runs</small>
                {selected === b && <Check size={15} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <div className="fz-action">
            {locked ? (
              <strong role="status">
                <Check size={17} aria-hidden="true" />
                Locked in · {pretty(locked.bucket)} runs
              </strong>
            ) : !user ? (
              <a href="#account">Sign in to predict</a>
            ) : (
              <button type="button" onClick={submit} disabled={!connected || busy || !selected}>
                <LockKeyhole size={15} aria-hidden="true" />
                {busy ? 'Saving…' : !connected ? 'Reconnecting…' : 'Lock prediction'}
              </button>
            )}
            <small>
              {locked ? 'Results after the over' : 'Locks on the first delivery'}
              <br />
              Exact +10 · Adjacent +3 · Miss 0
            </small>
          </div>
        </>
      ) : (
        <p className="fz-sub" role="status">
          {data ? 'Final over underway. Picks reopen next game.' : 'Waiting for the live score…'}
        </p>
      )}
      <div role="status" className="fz-feedback">
        {notice && <p>{notice}</p>}
        {error && (
          <p>
            {error}{' '}
            <button type="button" onClick={() => refresh((n) => n + 1)}>
              Refresh picks
            </button>
          </p>
        )}
        {playing && (
          <p>
            In play · Over {playing.over} · Your pick {pretty(playing.bucket)}
          </p>
        )}
        {result && (
          <p>
            G{result.game} · Innings {result.innings} · Over {result.over} ·{' '}
            {result.voided ? (
              'Over unplayed, pick void'
            ) : (
              <>
                Picked {pretty(result.bucket)} · {result.runs} {result.runs === 1 ? 'run' : 'runs'}{' '}
                <b>+{result.points} pts</b>
              </>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
