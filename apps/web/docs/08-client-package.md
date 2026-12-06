# Client package

`@webhook-lab/client` has no dependencies. It does three things: sends an event to a source, checks that a delivery is genuine, and signs you in from the command line. It needs Node 22 or newer.

```bash
npm install @webhook-lab/client
```

## Sign in from the command line

```bash
npx @webhook-lab/client login
```

It prints a code such as `ABCD-2345`. Open the dashboard, go to **Settings, Access**, type the code under **Sign in the command line**, check the device name, and approve. The tool then saves a new API key in `~/.config/webhook-lab/config.json`, readable only by you. The key shows up in your list of API keys, named `CLI: <device>`, so you can revoke it there.

To use another server, add `--url https://your-host.example`. The environment variables `WEBHOOK_LAB_URL` and `WEBHOOK_LAB_KEY` override the saved login, which is what to use in CI. `npx @webhook-lab/client logout` forgets the saved key.

## Send an event

From the command line, to the source named `orders`:

```bash
npx @webhook-lab/client send orders '{"type":"order.created","id":"ord_123"}'
echo '{"type":"order.created"}' | npx @webhook-lab/client send orders
```

From code:

```js
import { WebhookLab } from '@webhook-lab/client';

const lab = new WebhookLab({ baseUrl: process.env.WEBHOOK_LAB_URL, apiKey: process.env.WEBHOOK_LAB_KEY });
const { eventId } = await lab.send('orders', { type: 'order.created', id: 'ord_123' });
```

`send` looks the source up by name once and remembers it. A rate limit that clears within 30 seconds is waited out, up to three tries. Anything else, including the daily limit, throws a `WebhookLabError` with the API's error code (`error.code`) and the HTTP status. It does not retry after a network failure, because the event may already have arrived.

## Check a delivery

```js
import { verifySignature } from '@webhook-lab/client';

// Express: use the raw body, before any JSON parsing
app.post('/hooks/orders', express.raw({ type: '*/*' }), (req, res) => {
  const ok = verifySignature({ secret: process.env.SIGNING_SECRET, headers: req.headers, body: req.body });
  if (!ok) return res.sendStatus(401);
  // ... handle the event
  res.sendStatus(200);
});
```

It returns `true` only when the signature matches the secret over the exact body and the timestamp is within five minutes. Pass an array of secrets while you are rotating one. See [Receiving deliveries](04-receiving-deliveries.md) for what is signed.
