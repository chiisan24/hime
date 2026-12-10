import type { Express, RequestHandler, Response } from "express";

import type { Result } from "@ehime-vote-navigator/domain";

import type { ElectionAdminError, ElectionAdminErrorCode, ElectionAdminService } from "./adminService.js";

/*
 * Routes of the local election admin. They are registered on the local API app (app.ts), so
 * every request has already passed the Host (127.0.0.1:8787 / localhost:8787), Origin (the
 * local Vite servers only), method, JSON and nonce checks of middleware/localBoundary.ts.
 * The body is data only: no route takes a file path or a command.
 */

export const ELECTION_ADMIN_ROUTE_PREFIX = "/api/v1/election-admin";

const STATUS_BY_CODE: Readonly<Record<ElectionAdminErrorCode, number>> = {
  REGISTRY_INVALID: 409,
  MANUAL_ENTRIES_INVALID: 409,
  PLAN_INVALID: 409,
  DRAFT_INVALID: 400,
  BUILD_FAILED: 422,
  BACKUP_FAILED: 500,
  SAVE_FAILED: 500,
  ROLLBACK_FAILED: 500,
};

const INTERNAL_FAILURE = Object.freeze({
  error: { code: "INTERNAL_FAILURE", message: "処理できませんでした。ファイルは変更していません。" },
  ok: false,
});

function send(response: Response, status: number, body: unknown): void {
  response.set("Cache-Control", "no-store");
  response.status(status).json(body);
}

function handle(task: (body: unknown) => Promise<Result<unknown, ElectionAdminError>>): RequestHandler {
  return (request, response) => {
    void task(request.body as unknown).then(
      (result) => {
        if (result.ok) {
          send(response, 200, { data: result.value, ok: true });
        } else {
          send(response, STATUS_BY_CODE[result.error.code], { error: result.error, ok: false });
        }
      },
      // Never reflect the exception: it could carry a file path or data.
      () => {
        send(response, 500, INTERNAL_FAILURE);
      },
    );
  };
}

export function registerElectionAdminRoutes(app: Express, service: ElectionAdminService): void {
  app.get(`${ELECTION_ADMIN_ROUTE_PREFIX}/state`, handle(() => service.state()));
  app.post(`${ELECTION_ADMIN_ROUTE_PREFIX}/preview`, handle((body) => service.preview(body)));
  app.post(`${ELECTION_ADMIN_ROUTE_PREFIX}/save`, handle((body) => service.save(body)));
}
