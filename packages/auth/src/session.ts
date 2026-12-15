import type { Auth } from "./auth";

/** The authenticated person behind a request. Never taken from the request body. */
export type Actor = {
  userId: string;
  tenantId: string;
  isSuperAdmin: boolean;
};

/** The part of Better Auth this module uses (a narrow seam, so tests need no database). */
type SessionReader = { api: Pick<Auth["api"], "getSession"> };

/** Resolves the actor from the session cookie; null when signed out, inactive or tenant-less. */
export async function actorFromHeaders(
  auth: SessionReader,
  headers: Headers,
): Promise<Actor | null> {
  // Always re-read the DB session so cookieCache cannot outlive a revoke/reset (D124). With the
  // cookie cache disabled Better Auth reads the session joined with its user row in one statement,
  // so `session.user` already holds the current `active`, `tenantId` and `isSuperAdmin`.
  const session = await auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  if (!session) return null;
  const { id, tenantId, isSuperAdmin, active } = session.user;
  if (active !== true || !tenantId) return null;
  return { userId: id, tenantId, isSuperAdmin: isSuperAdmin === true };
}
