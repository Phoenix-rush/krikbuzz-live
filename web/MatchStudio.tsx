import { useState, useRef, useEffect } from 'react';
import { Radio, Mic, MicOff, ArrowUp, ChevronDown, Sparkles, Flag } from 'lucide-react';
import { api, problem } from './api.js';
import { listenFans } from './fanChannel.js';
import { Alerts, saveOffline } from './Alerts.js';
import { label, shortLine, type Recap, type Answer } from '../shared/studio.js';
import type { Fixture, PublicUser } from '../shared/contracts.js';
import type { ScoreView } from '../shared/cricket.js';
import './studio.css';

type Voice = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start: () => void;
  abort: () => void;
};
type VoiceConstructor = new () => Voice;
function voiceAPI() {
  const browser = window as Window & {
    SpeechRecognition?: VoiceConstructor;
    webkitSpeechRecognition?: VoiceConstructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}
const topics = ['Top scorer?', 'Last over?', 'Target?', 'Who is on strike?'];
function Ask({ path, offline }: { path: string; offline: boolean }) {
  const [value, set] = useState(''),
    [feedback, say] = useState(''),
    [busy, wait] = useState(false),
    [listening, listen] = useState(false);
  const [reply, show] = useState<{ question: string; result: Answer }>();
  const input = useRef<HTMLInputElement>(null);
  const session = useRef<Voice | null>(null);
  useEffect(
    () => () => {
      const current = session.current;
      session.current = null;
      current?.abort();
    },
    [],
  );
  async function send(question: string) {
    question = question.trim();
    if (!question || busy || offline || listening) return;
    wait(true);
    say('');
    set(question);
    show(undefined);
    try {
      const result = await api<Answer>(path + '/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      show({ question, result });
    } catch (e) {
      say(problem(e));
    } finally {
      wait(false);
    }
  }
  function mic() {
    if (session.current) {
      const old = session.current;
      session.current = null;
      old.abort();
      listen(false);
      say('');
      return;
    }
    const Speech = voiceAPI();
    if (!Speech) {
      say('Voice input is unavailable in this browser. Type your question instead.');
      input.current?.focus();
      return;
    }
    try {
      const rec = new Speech();
      session.current = rec;
      rec.lang = 'en-IN';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (e) => {
        if (rec !== session.current) return;
        const words = e.results[0]?.[0]?.transcript.trim();
        if (words) {
          set(words.slice(0, 240));
          say('Check the words, then press send.');
          input.current?.focus();
        }
      };
      rec.onerror = (e) => {
        if (rec === session.current) {
          say(
            e.error === 'not-allowed'
              ? 'Microphone permission was denied. You can type instead.'
              : 'Voice input stopped. Try again or type your question.',
          );
          listen(false);
          session.current = null;
        }
      };
      rec.onend = () => {
        if (rec === session.current) {
          session.current = null;
          listen(false);
          say((msg) =>
            msg.startsWith('Listening') ? 'No speech detected. Try again or type.' : msg,
          );
        }
      };
      rec.start();
      listen(true);
      say('Listening… Tap the microphone to stop.');
    } catch {
      listen(false);
      session.current = null;
      say('Voice input is unavailable. You can type instead.');
    }
  }
  return (
    <section className="ks-ask" aria-labelledby="ks-ask-title">
      <h2 id="ks-ask-title">
        <Sparkles size={21} aria-hidden="true" />
        Ask the match
      </h2>
      <p className="ks-caption">Answers from recorded deliveries</p>
      <div className="ks-topics">
        {topics.map((q) => (
          <button
            type="button"
            key={q}
            disabled={offline || busy || listening}
            onClick={() => void send(q)}
          >
            {q}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(value);
        }}
      >
        <input
          ref={input}
          aria-label="Cricket question"
          placeholder="Ask about this game…"
          maxLength={240}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
        <button
          type="button"
          aria-label={listening ? 'Stop listening' : 'Voice question'}
          aria-pressed={listening}
          className="ks-mic"
          onClick={mic}
          disabled={busy || offline}
        >
          {listening ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
        <button
          type="submit"
          aria-label="Send question"
          disabled={busy || !value.trim() || listening || offline}
        >
          <ArrowUp size={20} />
        </button>
      </form>
      <div className="ks-reply" role="status" aria-live="polite">
        {busy
          ? 'Checking the scorebook…'
          : offline
            ? 'Reconnect to ask a question.'
            : feedback ||
              (reply ? (
                <>
                  <strong>{reply.question}</strong>
                  <p>{reply.result.answer}</p>
                  <small>
                    Game {reply.result.game} · through #{reply.result.seq} ·{' '}
                    {reply.result.engine === 'gemini' ? 'Gemini + scorebook' : 'Scorebook'}
                  </small>
                </>
              ) : (
                ''
              ))}
      </div>
      <small className="ks-fine">
        Match questions may go to Gemini. Voice uses your browser’s speech service.
      </small>
    </section>
  );
}

function Highlights({ path, lastEnd }: { path: string; lastEnd: number }) {
  const [recaps, save] = useState<Recap[]>([]);
  const [failed, fail] = useState(false),
    [attempt, retry] = useState(0);
  const [index, select] = useState(0);
  useEffect(() => {
    let alive = true,
      timer: number | undefined;
    async function fetchRecaps(round = 0) {
      try {
        const { recaps: items } = await api<{ recaps: Recap[] }>(path + '/recap');
        if (!alive) return;
        save(items);
        select(0);
        fail(false);
        if ((items[0]?.seq ?? 0) < lastEnd && round < 5)
          timer = window.setTimeout(() => void fetchRecaps(round + 1), 2600);
      } catch {
        if (alive) fail(true);
      }
    }
    void fetchRecaps();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [path, lastEnd, attempt]);
  const current = recaps[index];
  const pending = lastEnd > (recaps[0]?.seq ?? 0);
  return (
    <details className="ks-highs">
      <summary>
        <Flag size={16} aria-hidden="true" />
        <b>Innings highlights</b>
        <span>
          {pending
            ? 'Preparing recap…'
            : recaps[0]
              ? `Game ${recaps[0].game} · Innings ${recaps[0].innings}`
              : 'After the innings'}
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      {current ? (
        <div>
          {recaps.length > 1 && (
            <div className="ks-topics">
              {recaps.map((x, i) => (
                <button
                  type="button"
                  key={x.seq}
                  aria-pressed={index === i}
                  onClick={() => select(i)}
                >
                  G{x.game} · Innings {x.innings}
                </button>
              ))}
            </div>
          )}
          <h3>{current.title}</h3>
          <ol>
            {current.highlights.map((t, i) => (
              <li key={i}>
                <strong>0{i + 1}</strong>
                {t}
              </li>
            ))}
          </ol>
          <small>
            {current.engine === 'gemini' ? 'Selected by Gemini' : 'Scorebook recap'} · #
            {current.seq}
          </small>
        </div>
      ) : (
        <p>
          {pending ? 'Preparing highlights…' : 'Three highlights will appear when an innings ends.'}
        </p>
      )}
      {(failed || pending) && (
        <button className="ks-retry" type="button" onClick={() => retry((n) => n + 1)}>
          Refresh highlights
        </button>
      )}
    </details>
  );
}
export function MatchStudio({ match, user }: { match: Fixture; user: PublicUser | null }) {
  const path = '/matches/' + encodeURIComponent(match.id);
  const [data, save] = useState<ScoreView | null>(null),
    [state, status] = useState('connecting');
  const [more, expand] = useState(false);
  const [finished, setFinished] = useState(0);
  useEffect(
    () =>
      listenFans((e) => {
        if (e.type !== 'score' || e.matchId !== match.id) return;
        status(e.status);
        if (e.data) {
          save(e.data);
          saveOffline(match, e.data);
          const end = e.data.recent.find((b) => b.phase !== 'playing');
          if (end) setFinished((n) => Math.max(n, end.seq));
        }
      }),
    [match],
  );
  const balls = data?.recent ?? [];
  return (
    <div id="studio" className="kb-studio">
      <div className="ks-pair">
        <section className="ks-ticker" aria-labelledby="ks-lines">
          <div className="ks-heading">
            <h2 id="ks-lines">
              <Radio size={21} aria-hidden="true" />
              Commentary
            </h2>
            <Alerts path={path} user={user} />
          </div>
          <p className="ks-caption">
            {state === 'live'
              ? balls[0]?.commentarySource === 'gemini'
                ? 'Gemini commentary'
                : 'Ball by ball'
              : 'Updates paused'}{' '}
            ·{' '}
            {data ? 'Game ' + data.state.game + ' · Innings ' + data.state.innings : 'Connecting…'}
          </p>
          {!balls.length ? (
            <p>Waiting for the first delivery…</p>
          ) : (
            <ol className="ks-lines" tabIndex={more ? 0 : undefined} aria-label="Latest deliveries">
              {balls.slice(0, more ? 24 : 3).map((b, i) => (
                <li key={b.seq} data-event={b.outcome}>
                  <div>
                    <strong>{label(b)}</strong>
                    <span>#{b.seq}</span>
                  </div>
                  <b>{b.outcome}</b>
                  <p>
                    {(b.game !== data?.state.game || b.innings !== data?.state.innings) && (
                      <small>
                        G{b.game} · I{b.innings} ·{' '}
                      </small>
                    )}
                    {b.commentary ?? shortLine(b)}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {balls.length > 3 && (
            <button
              className="ks-expand"
              type="button"
              aria-expanded={more}
              onClick={() => expand(!more)}
            >
              {more ? 'Show latest three' : 'View last ' + balls.length + ' balls'}
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          )}
        </section>
        <Ask path={path} offline={state === 'offline'} />
      </div>
      <Highlights path={path} lastEnd={finished} />
    </div>
  );
}
