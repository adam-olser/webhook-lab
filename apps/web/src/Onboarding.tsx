import { CliHint } from './CliHint';
import { useDemoSetup } from './demo-setup';
import { useEndpoints, useSources } from './lookups';
import { Link } from './navigation';
import { useSendTestEvent } from './send-test-event';

/**
 * What a new account sees until its first event: the steps, ticked from what it actually has,
 * with a button that sends the first event itself.
 */
export function Onboarding() {
  const sources = useSources();
  const endpoints = useEndpoints();
  const send = useSendTestEvent();
  const demo = useDemoSetup();
  const first = sources.items[0];
  const hasSource = first !== undefined;
  const hasEndpoint = endpoints.items.length > 0;

  const steps = [
    {
      title: 'Create a source',
      text: 'One ingest URL. Name it after whatever sends the webhooks.',
      done: hasSource,
      go: { href: '/sources', label: 'Create a source' },
    },
    {
      title: 'Create an endpoint and subscribe it',
      text: 'A URL of yours that should receive events. Subscribe it to the source on the Endpoints page.',
      done: hasEndpoint,
      go: { href: '/endpoints', label: 'Create an endpoint' },
    },
  ];
  const next = steps.find((s) => !s.done);

  return (
    <div className="card onboarding">
      <h2>Nothing received yet</h2>
      <p className="muted">Three steps to your first delivery:</p>
      {sources.loaded && endpoints.loaded && !(hasSource && hasEndpoint) && (
        <p>
          <button
            className="btn primary"
            disabled={demo.isPending}
            onClick={() => {
              demo.mutate({ sourceId: first?.id, endpointId: endpoints.items[0]?.id });
            }}
          >
            Set up a demo for me
          </button>{' '}
          <span className="muted">
            Creates a source and an endpoint that points at the built-in demo receiver, and sends
            the first event. Or do the steps yourself:
          </span>
        </p>
      )}
      <ol aria-label="First steps">
        {steps.map((s) => (
          <li key={s.title}>
            <strong>{s.title}</strong>
            <span className={`badge ${s.done ? 'succeeded' : 'idle'}`}>
              {s.done ? 'Done' : 'To do'}
            </span>
            <span className="muted">{s.text}</span>
            {s === next && <Link href={s.go.href}>{s.go.label}</Link>}
          </li>
        ))}
        <li>
          <strong>Send a test event</strong>
          <span className="badge idle">To do</span>
          <span className="muted">
            It goes through your source like a real one, and you will see its delivery and attempts
            here.
          </span>
          <button
            className="btn primary"
            disabled={first === undefined || send.isPending}
            onClick={() => {
              if (first !== undefined) send.mutate(first.id);
            }}
          >
            Send a test event
          </button>
          {first === undefined && <span className="muted hint">Create a source first.</span>}
          {first !== undefined && !hasEndpoint && (
            <span className="muted hint">
              Nothing will be delivered until an endpoint is subscribed.
            </span>
          )}
        </li>
      </ol>
      <CliHint />
    </div>
  );
}
