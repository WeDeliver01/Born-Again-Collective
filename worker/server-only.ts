// The worker is a plain Node process, not a React server. Next's "server-only" guard throws
// outside a React Server Component build, so the worker bundle aliases it to this empty module.
export {};
