/**
 * Whether `@webhook-lab/client` is on npm. The hint below stays hidden until this is true, so the
 * dashboard never tells anyone to run a package that does not exist. Set it in the pull request that
 * publishes the package.
 */
const CLIENT_PUBLISHED = false;

/** The command-line way in, for someone who would rather not click through the dashboard. */
export function CliHint({ published = CLIENT_PUBLISHED }: { published?: boolean }) {
  if (!published) return null;
  return (
    <p className="muted">
      Prefer the terminal? Run{' '}
      <code>{`npx @webhook-lab/client login --url ${window.location.origin}`}</code>, approve the
      code on the Access page, then send events with <code>npx @webhook-lab/client send</code>. See
      the <a href="/docs/client-package">client package docs</a>.
    </p>
  );
}
