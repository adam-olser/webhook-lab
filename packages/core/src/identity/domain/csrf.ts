/** The fixed value the dashboard sends on every state-changing request. */
const CSRF_HEADER_VALUE = 'webhook-lab';

/**
 * The Origin header of a browser request must be exactly the site's own origin. Anything else,
 * including a missing header, the literal `null` of a sandboxed frame, or an unparsable
 * configured url, is refused.
 */
export function isSameOrigin(originHeader: string | undefined, publicUrl: string): boolean {
  if (originHeader === undefined) return false;
  try {
    return originHeader === new URL(publicUrl).origin;
  } catch {
    return false;
  }
}

/** A cross-site request cannot add a custom header without a CORS preflight the server never approves. */
export const hasCsrfHeader = (value: string | undefined): boolean => value === CSRF_HEADER_VALUE;
