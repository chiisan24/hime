import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../../app.js";
import { SessionResponseSchema } from "../../routes/session.js";
import { registerElectionAdminRoutes } from "./adminRoutes.js";
import type { ElectionAdminService } from "./adminService.js";

/*
 * The election admin routes sit behind the local boundary of the API: only the local Vite
 * origins may call them, only on 127.0.0.1:8787 / localhost:8787, and a save needs the nonce.
 */

const ALLOWED_HOST = "127.0.0.1:8787";
const ALLOWED_ORIGIN = "http://127.0.0.1:5173";

function fakeService(calls: string[], failure?: Error): ElectionAdminService {
  return {
    preview: async () => {
      calls.push("preview");
      return { ok: true, value: { issues: [{ message: "テスト", path: "" }], valid: false } };
    },
    save: async () => {
      calls.push("save");
      if (failure !== undefined) {
        throw failure;
      }
      return { ok: false, error: { code: "DRAFT_INVALID", issues: [], message: "入力内容に誤りがあるため、保存していません。" } };
    },
    state: async () => {
      calls.push("state");
      return {
        ok: true,
        value: { current: null, currentError: null, localElections: [], manual: [], plan: null, trackedElections: [] },
      };
    },
  };
}

function appWith(service: ElectionAdminService) {
  return createApp({ registerRoutes: (app) => registerElectionAdminRoutes(app, service) });
}

async function nonceOf(app: ReturnType<typeof appWith>): Promise<string> {
  const response = await request(app).get("/api/v1/session").set("Host", ALLOWED_HOST).set("Origin", ALLOWED_ORIGIN).expect(200);
  return SessionResponseSchema.parse(response.body).data.nonce;
}

describe("election admin routes", () => {
  it("answers the local Vite origin with no-store", async () => {
    const calls: string[] = [];
    const response = await request(appWith(fakeService(calls)))
      .get("/api/v1/election-admin/state")
      .set("Host", ALLOWED_HOST)
      .set("Origin", ALLOWED_ORIGIN)
      .expect(200);

    expect(response.body).toMatchObject({ data: { localElections: [] }, ok: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(calls).toEqual(["state"]);
  });

  it.each([
    ["an outside origin", ALLOWED_HOST, "https://evil.example"],
    ["no origin", ALLOWED_HOST, undefined],
    ["an outside host", "evil.example:8787", ALLOWED_ORIGIN],
  ])("refuses %s before the route runs", async (_label, host, origin) => {
    const calls: string[] = [];
    const call = request(appWith(fakeService(calls))).get("/api/v1/election-admin/state").set("Host", host);
    const response = await (origin === undefined ? call : call.set("Origin", origin)).expect(403);

    expect(response.body).toMatchObject({ error: { code: "LOCAL_REQUEST_REJECTED" }, ok: false });
    expect(calls).toEqual([]);
  });

  it("refuses a save without the nonce or without JSON", async () => {
    const calls: string[] = [];
    const app = appWith(fakeService(calls));

    await request(app)
      .post("/api/v1/election-admin/save")
      .set("Host", ALLOWED_HOST)
      .set("Origin", ALLOWED_ORIGIN)
      .send({ targetElectionId: "x" })
      .expect(403);
    await request(app)
      .post("/api/v1/election-admin/save")
      .set("Host", ALLOWED_HOST)
      .set("Origin", ALLOWED_ORIGIN)
      .set("x-ehime-local-nonce", await nonceOf(app))
      .set("Content-Type", "text/plain")
      .send("{}")
      .expect(415);

    expect(calls).toEqual([]);
  });

  it("passes a save with the nonce to the service and maps an invalid draft to 400", async () => {
    const calls: string[] = [];
    const app = appWith(fakeService(calls));

    const response = await request(app)
      .post("/api/v1/election-admin/save")
      .set("Host", ALLOWED_HOST)
      .set("Origin", ALLOWED_ORIGIN)
      .set("x-ehime-local-nonce", await nonceOf(app))
      .send({ elections: [], manual: [], targetElectionId: "x" })
      .expect(400);

    expect(response.body).toMatchObject({ error: { code: "DRAFT_INVALID" }, ok: false });
    expect(calls).toEqual(["save"]);
  });

  it("answers a failure with a fixed message that does not reflect the exception", async () => {
    const calls: string[] = [];
    const app = appWith(fakeService(calls, new Error("C:\\secret\\path")));

    const response = await request(app)
      .post("/api/v1/election-admin/save")
      .set("Host", ALLOWED_HOST)
      .set("Origin", ALLOWED_ORIGIN)
      .set("x-ehime-local-nonce", await nonceOf(app))
      .send({})
      .expect(500);

    expect(response.body).toMatchObject({ error: { code: "INTERNAL_FAILURE" }, ok: false });
    expect(JSON.stringify(response.body)).not.toContain("secret");
  });
});
