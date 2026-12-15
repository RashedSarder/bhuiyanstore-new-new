import { describe, expect, it } from "vitest";
import { actorFromHeaders } from "./session";

type User = {
  id: string;
  tenantId?: string | null | undefined;
  isSuperAdmin?: boolean;
  active?: boolean;
};

/** A Better Auth stand-in that records each getSession call and answers with `user`. */
function fakeAuth(user: User | null) {
  const calls: unknown[] = [];
  const auth = {
    api: {
      getSession: async (request: unknown) => {
        calls.push(request);
        return user ? { session: { id: "s1", userId: user.id }, user } : null;
      },
    },
  };
  return { auth: auth as never, calls };
}

const headers = new Headers({ cookie: "better-auth.session_token=abc" });

describe("actorFromHeaders", () => {
  it("is null when signed out", async () => {
    expect(await actorFromHeaders(fakeAuth(null).auth, headers)).toBeNull();
  });

  it("returns the actor of an active user with a tenant", async () => {
    const { auth } = fakeAuth({ id: "u1", tenantId: "t1", isSuperAdmin: false, active: true });
    expect(await actorFromHeaders(auth, headers)).toEqual({
      userId: "u1",
      tenantId: "t1",
      isSuperAdmin: false,
    });
  });

  it("keeps the super-admin flag", async () => {
    const { auth } = fakeAuth({ id: "u1", tenantId: "t1", isSuperAdmin: true, active: true });
    expect((await actorFromHeaders(auth, headers))?.isSuperAdmin).toBe(true);
  });

  it("rejects a deactivated user", async () => {
    const { auth } = fakeAuth({ id: "u1", tenantId: "t1", isSuperAdmin: true, active: false });
    expect(await actorFromHeaders(auth, headers)).toBeNull();
  });

  it("rejects a user whose active flag is missing", async () => {
    const { auth } = fakeAuth({ id: "u1", tenantId: "t1", isSuperAdmin: false });
    expect(await actorFromHeaders(auth, headers)).toBeNull();
  });

  it("rejects a user without a tenant", async () => {
    for (const tenantId of [null, undefined, ""]) {
      const { auth } = fakeAuth({ id: "u1", tenantId, isSuperAdmin: false, active: true });
      expect(await actorFromHeaders(auth, headers)).toBeNull();
    }
  });

  it("treats a missing super-admin flag as false", async () => {
    const { auth } = fakeAuth({ id: "u1", tenantId: "t1", active: true });
    expect((await actorFromHeaders(auth, headers))?.isSuperAdmin).toBe(false);
  });

  it("always reads the session from the database, never the cookie cache (D124)", async () => {
    const { auth, calls } = fakeAuth({ id: "u1", tenantId: "t1", active: true });
    await actorFromHeaders(auth, headers);
    expect(calls).toEqual([{ headers, query: { disableCookieCache: true } }]);
  });
});
