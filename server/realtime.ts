import type { IncomingMessage, Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import { onCommit } from './committed.js';
import type { Database } from './db.js';
import { replay } from './deliveries.js';

type Peer = {
  socket: WebSocket;
  cursor: number;
  ready: boolean;
  sending: boolean;
  alive: boolean;
};

const maxBuffered = 256 * 1024;

class Room {
  readonly peers = new Set<Peer>();
  private readonly recent = new Map<number, string>();
  private head = 0;
  private checking = false;

  constructor(
    private db: Database,
    private id: string,
  ) {}

  // A notification can arrive before the handshake query returns, during replay,
  // or even out of order. It can only raise the target, never move a peer's cursor.
  advance(seq: number, frame?: string) {
    if (frame) {
      this.recent.set(seq, frame);
      if (this.recent.size > 128) this.recent.delete(this.recent.keys().next().value!);
    }
    if (seq <= this.head) return;
    this.head = seq;
    for (const peer of this.peers) this.wake(peer);
  }

  private getMatch() {
    return this.db.match.findUnique({ where: { id: this.id }, select: { seq: true } });
  }

  async join(peer: Peer) {
    this.peers.add(peer);
    try {
      const match = await this.getMatch();
      if (!this.peers.has(peer)) return;
      if (!match || peer.cursor > Math.max(match.seq, this.head)) {
        return peer.socket.close(1008, 'Unknown match or future cursor');
      }
      this.advance(match.seq);
      peer.ready = true;
      this.wake(peer);
    } catch {
      peer.socket.close(1011, 'Cannot read match');
    }
  }

  // One cursor check per active match, independent of viewer count. This also
  // repairs missed notifications, e.g. a commit by a different process.
  async reconcile() {
    if (this.checking) return;
    this.checking = true;
    try {
      const match = await this.getMatch();
      if (!match) {
        for (const p of this.peers) p.socket.close(1008, 'Unknown match');
      } else if (match.seq > this.head) {
        // Read the tail once for all connected viewers. Older history is paged
        // on demand by each viewer's replay, without buffering the full log.
        const from = Math.max(this.head, match.seq - 128);
        for await (const b of replay(this.db, this.id, from, match.seq)) {
          this.advance(b.seq, JSON.stringify(b));
        }
      }
    } catch {
      for (const p of this.peers) p.socket.close(1011, 'Feed temporarily unavailable');
    } finally {
      this.checking = false;
    }
  }

  private wake(peer: Peer) {
    if (
      !peer.ready ||
      peer.sending ||
      peer.cursor >= this.head ||
      peer.socket.readyState !== WebSocket.OPEN
    )
      return;
    peer.sending = true;
    void this.pump(peer)
      .catch(() => {
        peer.socket.close(1011, 'Replay interrupted');
      })
      .finally(() => {
        peer.sending = false;
        // Covers a commit between async pump completion and this callback.
        this.wake(peer);
      });
  }

  private async pump(peer: Peer) {
    const ws = peer.socket;
    // This is the only writer. A live ball can never overtake a replayed ball.
    while (ws.readyState === WebSocket.OPEN && peer.cursor < this.head) {
      const cached = this.recent.get(peer.cursor + 1);
      if (cached) {
        if (ws.bufferedAmount > maxBuffered && !(await writable(ws))) return;
        ws.send(cached);
        peer.cursor++;
        continue;
      }
      const through = this.head;
      for await (const ball of replay(this.db, this.id, peer.cursor, through)) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ball.matchId !== this.id || ball.seq !== peer.cursor + 1)
          throw Error('Corrupt delivery');
        if (ws.bufferedAmount > maxBuffered && !(await writable(ws))) return;
        ws.send(JSON.stringify(ball));
        peer.cursor = ball.seq;
      }
    }
  }
}

// Only the affected socket waits. A stalled viewer resumes from its own last
// applied seq after reconnect. Never discard individual deliveries to save RAM.
async function writable(ws: WebSocket) {
  const deadline = Date.now() + 5000;
  while (ws.readyState === WebSocket.OPEN && ws.bufferedAmount > maxBuffered / 2) {
    if (Date.now() >= deadline) {
      ws.terminate();
      return false;
    }
    await delay(20);
  }
  return ws.readyState === WebSocket.OPEN;
}

export function attachRealtime(server: Server, db: Database) {
  const rooms = new Map<string, Room>();
  const hub = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 1024,
    clientTracking: true,
  });
  const unsubscribe = onCommit(db, (ball) => {
    const room = rooms.get(ball.matchId);
    if (room) room.advance(ball.seq, JSON.stringify(ball));
  });
  const reconcile = setInterval(() => {
    for (const room of rooms.values()) void room.reconcile();
  }, 500);
  const heartbeat = setInterval(() => {
    for (const room of rooms.values())
      for (const peer of room.peers) {
        if (!peer.alive || peer.socket.readyState !== WebSocket.OPEN) peer.socket.terminate();
        else {
          peer.alive = false;
          peer.socket.ping();
        }
      }
  }, 15000);
  reconcile.unref();
  heartbeat.unref();

  function upgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) {
    socket.on('error', () => socket.destroy());
    const reject = () => socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      reject();
      return;
    }
    const q = url.searchParams;
    const id = q.get('matchId');
    const raw = q.get('since') ?? '0';
    if (
      url.pathname !== '/ws' ||
      !id ||
      id.length > 128 ||
      id.includes('\0') ||
      q.getAll('matchId').length !== 1 ||
      q.getAll('since').length > 1 ||
      !/^\d+$/.test(raw) ||
      !Number.isSafeInteger(Number(raw))
    ) {
      reject();
      return;
    }
    hub.handleUpgrade(req, socket, head, (ws) => {
      const room = rooms.get(id) ?? new Room(db, id);
      rooms.set(id, room);
      const peer: Peer = {
        socket: ws,
        cursor: Number(raw),
        ready: false,
        sending: false,
        alive: true,
      };
      ws.on('error', () => ws.terminate());
      ws.on('pong', () => {
        peer.alive = true;
      });
      ws.on('message', () => ws.close(1008, 'Read-only feed'));
      ws.once('close', () => {
        room.peers.delete(peer);
        if (!room.peers.size && rooms.get(id) === room) rooms.delete(id);
      });
      void room.join(peer);
    });
  }
  server.on('upgrade', upgrade);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    clearInterval(reconcile);
    unsubscribe();
    server.off('upgrade', upgrade);
    for (const ws of hub.clients) ws.terminate();
    hub.close();
    rooms.clear();
  };
}
