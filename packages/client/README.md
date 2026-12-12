# @webhook-lab/client

Send events to [Webhook Lab](https://github.com/adam-olser/webhook-lab), check the signature of what it
delivers, and sign in from the command line. No dependencies; Node 22 or newer.

```sh
npx @webhook-lab/client login --url https://your-host.example   # approve the code in the dashboard
npx @webhook-lab/client send orders '{"type":"order.created","id":"ord_123"}'
```

```js
import { WebhookLab, verifySignature } from '@webhook-lab/client';
```

The full guide, including signature checking and the environment variables for CI, is in the
[documentation](https://github.com/adam-olser/webhook-lab/blob/main/apps/web/docs/08-client-package.md).

MIT licence.
