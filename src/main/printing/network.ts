import net from 'node:net';

/** Sends raw bytes to a network receipt printer (usually port 9100). */
export function sendToNetworkPrinter(host: string, port: number, data: Uint8Array, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(timeoutMs, () => finish(new Error(`The printer at ${host}:${port} did not answer.`)));
    socket.once('error', (e) => finish(new Error(`Could not reach the printer at ${host}:${port} (${(e as NodeJS.ErrnoException).code ?? e.message}).`)));
    socket.once('connect', () => {
      socket.end(Buffer.from(data), () => finish());
    });
  });
}
