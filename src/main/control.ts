import { app } from 'electron';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { sharedDir, storeBuild } from './store-mode';

export type ControlStatus = 'off' | 'waiting' | 'connected';
export type ControlHandler = (params: Record<string, unknown>) => Promise<unknown>;

const MAX_BUFFER = 2_000_000;
const AUTH_TIMEOUT_MS = 3000;

export class ControlServer {
  private server: Server | null = null;
  private readonly clients = new Set<Socket>();
  private readonly waiting = new Set<Socket>();
  private token = Buffer.alloc(0);
  private readonly file = storeBuild ? path.join(sharedDir, 'mcp.json') : path.join(app.getPath('userData'), 'mcp.json');

  constructor(
    private readonly handlers: Record<string, ControlHandler>,
    private readonly onStatus: (status: ControlStatus) => void,
  ) {}

  get status(): ControlStatus {
    if (!this.server) return 'off';
    return this.clients.size > 0 ? 'connected' : 'waiting';
  }

  start(): void {
    if (this.server) return;
    const token = randomBytes(32).toString('hex');
    this.token = Buffer.from(token);
    const pipe = `\\\\.\\pipe\\aurum-mcp-${randomBytes(8).toString('hex')}`;
    const server = createServer((socket) => this.accept(socket));
    server.on('error', () => this.stop());
    server.listen(pipe, () => {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify({ version: 1, pipe, token, pid: process.pid }));
      this.onStatus(this.status);
    });
    this.server = server;
  }

  stop(): void {
    this.token = Buffer.alloc(0);
    for (const client of [...this.clients, ...this.waiting]) client.destroy();
    this.clients.clear();
    this.waiting.clear();
    this.server?.close();
    this.server = null;
    try {
      rmSync(this.file, { force: true });
    } catch {}
    this.onStatus('off');
  }

  private accept(socket: Socket): void {
    let authed = false;
    let buffer = '';
    this.waiting.add(socket);
    socket.setEncoding('utf8');
    const send = (message: unknown) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
    };
    const timer = setTimeout(() => {
      if (!authed) socket.destroy();
    }, AUTH_TIMEOUT_MS);
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_BUFFER) {
        socket.destroy();
        return;
      }
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        let message: { token?: unknown; id?: unknown; method?: unknown; params?: unknown };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          socket.destroy();
          return;
        }
        if (!authed) {
          const offered = typeof message.token === 'string' ? Buffer.from(message.token) : Buffer.alloc(0);
          if (this.token.length === 0 || offered.length !== this.token.length || !timingSafeEqual(offered, this.token)) {
            socket.destroy();
            return;
          }
          authed = true;
          clearTimeout(timer);
          this.waiting.delete(socket);
          this.clients.add(socket);
          send({ ok: true, hello: { name: 'Aurum', version: app.getVersion() } });
          this.onStatus(this.status);
          continue;
        }
        const handler = typeof message.method === 'string' ? this.handlers[message.method] : undefined;
        if (!handler) {
          send({ id: message.id, ok: false, error: 'Unbekannte Methode' });
          continue;
        }
        const params = message.params && typeof message.params === 'object' ? (message.params as Record<string, unknown>) : {};
        handler(params).then(
          (result) => send({ id: message.id, ok: true, result }),
          (error: unknown) => send({ id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) }),
        );
      }
    });
    socket.on('close', () => {
      clearTimeout(timer);
      this.waiting.delete(socket);
      if (this.clients.delete(socket)) this.onStatus(this.status);
    });
    socket.on('error', () => {});
  }
}
