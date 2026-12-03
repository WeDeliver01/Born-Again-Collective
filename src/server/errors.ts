/** An error whose message is written for the person using the site and is safe to show them. */
export class UserError extends Error {
  readonly userFacing = true;
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

export function isUserError(err: unknown): err is UserError {
  return typeof err === "object" && err !== null && (err as { userFacing?: boolean }).userFacing === true;
}
