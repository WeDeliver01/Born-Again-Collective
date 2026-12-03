/**
 * The client's IP as seen by our own reverse proxy. The app runs behind exactly one proxy on the
 * VPS (docs/RUNBOOK.md), which sets X-Real-IP to the connecting address and appends it to
 * X-Forwarded-For. Anything to the left of that last entry was supplied by the client and can be
 * forged, so it is never used for a security decision.
 */
export function clientIp(h: { get(name: string): string | null }): string | null {
  const real = h.get("x-real-ip")?.trim();
  if (real) return normalise(real);
  const xff = h.get("x-forwarded-for");
  if (xff) {
    const last = xff.split(",").pop()?.trim();
    if (last) return normalise(last);
  }
  return null;
}

function normalise(ip: string): string {
  // An IPv4 address carried over IPv6 is the same address.
  return ip.replace(/^::ffff:/, "");
}
