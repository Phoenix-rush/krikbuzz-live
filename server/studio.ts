import type { Database } from './db.js';
import type { BallEvent } from '../shared/cricket.js';
import { onCommit } from './committed.js';
import { isReplica } from './bridge.js';
import { sendWicket } from './wickets.js';
import { refreshLanguage } from './commentary.js';
import { saveRecap } from './match-ai.js';

export function startStudio(db: Database) {
  let stopped = false,
    loading = false;
  const jobs = new Set<Promise<void>>();
  function later(work: () => Promise<unknown>) {
    if (stopped) return;
    const job = Promise.resolve()
      .then(work)
      .then(() => {})
      .catch(() => {
        console.warn('Background match update deferred.');
      })
      .finally(() => jobs.delete(job));
    jobs.add(job);
  }
  async function warm() {
    if (loading) return;
    loading = true;
    try {
      await refreshLanguage(db);
    } finally {
      loading = false;
    }
  }
  later(warm);
  // Recover the previous innings on first deployment and after an interrupted job.
  later(async () => {
    const last = await db.ball.findFirst({
      where: { matchId: 'demo' },
      orderBy: { seq: 'desc' },
      select: { payload: true },
    });
    if (!last) return;
    const head = last.payload as unknown as BallEvent;
    const done = head.phase !== 'playing';
    const innings = done ? head.innings : head.innings === 1 ? 2 : 1;
    const game = head.game - (!done && head.innings === 1 ? 1 : 0);
    if (game < 1) return;
    const row = await db.ball.findFirst({
      where: { matchId: 'demo', game, innings },
      orderBy: { seq: 'desc' },
      select: { payload: true },
    });
    if (row) await saveRecap(db, row.payload as unknown as BallEvent);
  });
  const timer = setInterval(() => later(warm), 15 * 60000);
  timer.unref();
  const remove = onCommit(db, (b) => {
    if (stopped || isReplica(b)) return;
    if (b.phase !== 'playing') later(() => saveRecap(db, b));
    if (b.wicket) later(() => sendWicket(db, b));
  });
  return async () => {
    stopped = true;
    remove();
    clearInterval(timer);
    await Promise.allSettled([...jobs]);
  };
}
