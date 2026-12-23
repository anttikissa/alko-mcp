const { PING_TOKEN, PING_CHANNEL } = process.env;
if (!PING_TOKEN || !PING_CHANNEL) throw new Error('Missing Ping notification settings');
// An argument replaces the text, to test delivery.
const text =
  process.argv[2] ?? 'Alko: The nightly catalog update or live API check failed. Check the alko-sync service log.';
const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' });
const response = await fetch(`https://ping.kissa.dev/api/channels/${encodeURIComponent(PING_CHANNEL)}/messages`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${PING_TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    text,
    clientId: `alko-${day}-${Bun.hash(text).toString(36)}`,
  }),
  signal: AbortSignal.timeout(20000),
});
if (!response.ok) throw new Error(`Ping notification failed: ${response.status}`);
