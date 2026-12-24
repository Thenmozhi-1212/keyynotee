// Live updates over Server-Sent Events (guide B6). After a change that matters the server sends a
// small message such as { "resource": "guests", "id": "..." } to everyone signed in. Messages carry
// ids, never records, so nothing private travels through the live channel; screens refetch.
import type { ServerResponse } from 'node:http';

export interface Change {
  resource: string;
  id?: string;
}

export class Hub {
  private clients = new Set<ServerResponse>();
  private beat: ReturnType<typeof setInterval> | undefined;

  add(res: ServerResponse) {
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
    if (!this.beat) this.beat = setInterval(() => this.send(': keep-alive\n\n'), 25_000);
  }

  publish(...changes: Change[]) {
    for (const c of changes) this.send(`data: ${JSON.stringify(c)}\n\n`);
  }

  get size() {
    return this.clients.size;
  }

  close() {
    clearInterval(this.beat);
    this.beat = undefined;
    for (const c of this.clients) c.end();
    this.clients.clear();
  }

  private send(chunk: string) {
    for (const c of this.clients) c.write(chunk);
  }
}
