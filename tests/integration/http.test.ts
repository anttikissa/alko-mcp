import { expect, test } from 'bun:test';
import { createServer } from 'node:net';
import { once } from 'node:events';

test('HTTP separates concurrent requests and requires a token outside health checks', async () => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  listener.close();
  await once(listener, 'close');
  const token = crypto.randomUUID();
  const proc = Bun.spawn([process.execPath, 'src/server.ts'], {
    env: { HOST: '127.0.0.1', PORT: String(port), API_TOKEN: token, ALKO_DB: ':memory:', LOG_LEVEL: 'silent' },
    stdout: 'ignore', stderr: 'inherit',
  });
  const base = 'http://127.0.0.1:' + port;
  try {
    const deadline = Date.now() + 3000;
    while (true) {
      try {
        const health = await fetch(base + '/health');
        expect(await health.json()).toEqual({ status: 'healthy' });
        break;
      } catch (error) {
        if (Date.now() >= deadline || proc.exitCode !== null) throw error;
        await Bun.sleep(25);
      }
    }
    expect((await fetch(base + '/mcp')).status).toBe(401);
    expect((await fetch(base + '/mcp', { headers: { Authorization: 'Bearer invalid' } })).status).toBe(401);
    await Promise.all(['tools/list', 'prompts/list', 'resources/list'].map(async (method, id) => {
      const response = await fetch(base + '/mcp', {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, id }), signal: AbortSignal.timeout(2000),
      });
      expect(response.status).toBe(200);
      const message = (await response.text()).split('data: ').pop();
      const result = JSON.parse(message);
      expect(result.id).toBe(id);
      expect(result.result[method.split('/')[0]].length).toBeGreaterThan(0);
    }));
  } finally {
    proc.kill();
    await proc.exited;
  }
});
