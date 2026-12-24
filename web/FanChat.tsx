import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageCircle, Send, ShieldCheck } from 'lucide-react';
import type { PublicUser } from '../shared/contracts.js';
import type { FanPost } from '../shared/fans.js';
import { api, authKey, problem } from './api.js';

type Props = {
  user: PublicUser | null;
  messages: FanPost[];
  mode: 'local' | 'gemini' | undefined;
  live: boolean;
  path: string;
  add: (p: FanPost) => void;
};
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
export function FanChat({ user, messages, mode, live, path, add }: Props) {
  const [text, setText] = useState('');
  const [posting, setPosting] = useState(false);
  const [warning, setWarning] = useState('');
  const [unseen, setUnseen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const near = useRef(true);
  function bottom() {
    const node = list.current;
    if (node) node.scrollTop = node.scrollHeight;
    near.current = true;
    setUnseen(false);
  }
  useEffect(() => {
    if (near.current) bottom();
    else setUnseen(true);
  }, [messages.at(-1)?.id]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (posting || !user || !text.trim()) return;
    setPosting(true);
    setWarning('');
    try {
      const { message } = await api<{ message: FanPost }>(path + '/chat', {
        method: 'POST',
        body: JSON.stringify({ text: text.trim() }),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + sessionStorage.getItem(authKey),
        },
      });
      near.current = true;
      add(message);
      setText((current) => (current === text ? '' : current));
      bottom();
    } catch (e) {
      setWarning(problem(e));
    } finally {
      setPosting(false);
    }
  }
  return (
    <section className="fz-chat" aria-label="Fan chat">
      <div className="fz-heading">
        <h2>
          <MessageCircle size={21} aria-hidden="true" />
          Fan chat
        </h2>
        <span className="fz-status" data-live={live}>
          {live ? 'Live' : 'Reconnecting'}
        </span>
      </div>
      <div
        className="fz-history"
        role="log"
        aria-label="Match messages"
        aria-relevant="additions"
        tabIndex={0}
        ref={list}
        onScroll={(e) => {
          const n = e.currentTarget;
          near.current = n.scrollHeight - n.scrollTop - n.clientHeight < 42;
          if (near.current) setUnseen(false);
        }}
      >
        {!messages.length ? (
          <div className="fz-quiet">
            <MessageCircle size={30} aria-hidden="true" />
            {mode ? (
              <>
                <strong>Start the conversation</strong>
                <span>Who’s turning the match?</span>
              </>
            ) : (
              'Loading messages…'
            )}
          </div>
        ) : (
          messages.map((m) => (
            <article key={m.id} className="fz-message" data-self={m.userId === user?.id}>
              <span className="fz-avatar" aria-hidden="true" data-hue={m.userId.charCodeAt(0) % 3}>
                {[...m.name][0]?.toUpperCase()}
              </span>
              <div>
                <div className="fz-by">
                  <strong>
                    <bdi>{m.name}</bdi>
                    {m.userId === user?.id ? ' (you)' : ''}
                  </strong>
                  <time dateTime={m.createdAt}>{time.format(new Date(m.createdAt))}</time>
                </div>
                <p dir="auto">{m.text}</p>
              </div>
            </article>
          ))
        )}
      </div>
      {unseen && (
        <button className="fz-toggle" type="button" onClick={bottom}>
          Jump to latest ↓
        </button>
      )}
      <div className="fz-compose">
        {user ? (
          <form onSubmit={submit}>
            <input
              aria-label="Message to fans"
              placeholder="Message fans…"
              maxLength={280}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setWarning('');
              }}
              autoComplete="off"
            />
            <button aria-label="Send message" type="submit" disabled={posting || !text.trim()}>
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <a href="#account">Sign in to chat</a>
        )}
        <div role="status">{posting ? 'Checking message…' : warning}</div>
        <small>
          <ShieldCheck size={15} aria-hidden="true" />
          {mode === 'gemini'
            ? 'AI moderation · Text may be sent to Gemini'
            : mode
              ? 'Local AI moderation · Keep it friendly'
              : 'Keep it friendly'}
          {text.length > 230 ? ' · ' + (280 - text.length) + ' left' : ''}
        </small>
      </div>
    </section>
  );
}
