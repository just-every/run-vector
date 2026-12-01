import { env } from "cloudflare:workers";
import { afterEach, expect, it } from "vitest";
import { contractWith } from "../contract-tags";
import { beforeCommit } from "./removal-interleaving";
import { addFile } from "../../src/core/features/discussion/repository";
import { createUlid } from "../../src/core/shared/ids";
import {
  cleanupPrivateFixtures,
  callPrivate,
  expectPrivateDenial,
  observedBucket,
  privateFixture,
  privateState,
} from "./discussion-projection-fixture";

afterEach(async () => {
  await cleanupPrivateFixtures();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM access_rate_limits"),
    env.DB.prepare("DELETE FROM oa_limits"),
  ]);
});

for (const method of ["POST", "DELETE"] as const)
  for (const phase of ["entry", "source-transaction"] as const)
    contractWith(
      it,
      "BASE-ACCESS-004 ISSUE-009 BASE-DATA-003",
      `file ${method} rejects foreign workspace at ${phase} without records or R2 effects`,
      async () => {
        const f = await privateFixture();
        let before: Awaited<ReturnType<typeof privateState>> | undefined;
        const change = async () => {
          await f.change("workspace");
          before = await privateState();
        };
        if (phase === "entry") await change();
        const db =
          phase === "entry"
            ? env.DB
            : beforeCommit(
                (query) =>
                  query.includes(
                    method === "POST"
                      ? "INSERT INTO issue_files"
                      : "UPDATE issue_files SET",
                  ),
                change,
              );
        const observed = observedBucket();
        const objects = (await env.FILES.list()).objects;
        const path = `/issues/${f.issue.identifier}/files${method === "DELETE" ? `/${f.file.id}` : ""}`;
        const response = await callPrivate(
          path,
          f.bobCookie,
          {
            method,
            headers: {
              "content-type": "text/plain",
              "x-file-name": "Rejected.txt",
            },
            ...(method === "POST" ? { body: "Rejected private bytes" } : {}),
          },
          { DB: db, FILES: observed.bucket },
        );
        expect(before).toBeDefined();
        expectPrivateDenial(response, await response.text(), 404);
        expect(await privateState()).toEqual(before);
        expect(observed.calls).toEqual({ get: 0, put: 0, delete: 0 });
        expect((await env.FILES.list()).objects).toEqual(objects);
        const peer = await callPrivate(path, f.cookie, {
          method,
          headers: {
            "content-type": "text/plain",
            "x-file-name": "Accepted.txt",
          },
          ...(method === "POST" ? { body: "Active operator bytes" } : {}),
        });
        expect(peer.status, await peer.clone().text()).toBe(
          method === "POST" ? 201 : 200,
        );
      },
    );

contractWith(it, "ISSUE-024 ROLE-002", "accepts screenshots only within the issue's private file boundary", async () => {
  const f = await privateFixture();
  const { teams } = await f.mutate("/settings/teams", "POST", {
    name: "Private screenshot review",
    identifierPrefix: "SCREENS",
    isPrivate: true,
  });
  const team = teams.find(team => team.identifierPrefix === "SCREENS")!;
  await f.mutate(`/settings/teams/${team.id}/members/${f.bob}`, "PUT", { role: "member" });
  const issue = await f.create({ teamId: team.id });
  const path = `/issues/${issue.identifier}/files`;
  const upload = (type: string, name: string, body: BodyInit) => callPrivate(path, f.bobCookie, {
    method: "POST",
    headers: { "content-type": type, "x-file-name": name, "x-vector-inline-image": "1" },
    body,
  });

  const before = await privateState();
  const objects = (await env.FILES.list()).objects;
  const refused = await upload("image/svg+xml", "refused.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  expect(refused.status).toBe(400);
  const mislabeled = await upload("image/png", "mislabeled.png", "This is not a PNG.");
  expect(mislabeled.status).toBe(400);
  expect(await mislabeled.json()).toMatchObject({ error: "invalid_upload" });
  expect(await privateState()).toEqual(before);
  expect((await env.FILES.list()).objects).toEqual(objects);

  const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jxL8AAAAASUVORK5CYII="), char => char.charCodeAt(0));
  const accepted = await upload("image/png", "screenshot.png", bytes);
  expect(accepted.status, await accepted.clone().text()).toBe(201);
  const { id } = await accepted.json<{ id: string }>();
  const projection = await f.data(f.bobCookie, `/issues/${issue.identifier}/discussion`);
  expect(projection.files).toEqual([expect.objectContaining({ id, state: "ready", contentType: "image/png" })]);

  const file = await callPrivate(`${path}/${id}`, f.bobCookie);
  expect(file.status).toBe(200);
  expect(file.headers.get("content-type")).toBe("image/png");
  expect(file.headers.get("content-disposition")).toMatch(/^attachment;/);
  expect(file.headers.get("x-content-type-options")).toBe("nosniff");
  expect(file.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);

  const observed = observedBucket();
  for (const [url, cookie] of [
    [`${path}/${id}`, f.caraCookie],
    [`/issues/${f.issue.identifier}/files/${id}`, f.cookie],
  ]) {
    const hidden = await callPrivate(url, cookie, {}, { FILES: observed.bucket });
    expectPrivateDenial(hidden, await hidden.text(), 404);
  }
  await f.change("workspace");
  const foreign = await callPrivate(`${path}/${id}`, f.bobCookie, {}, { FILES: observed.bucket });
  expectPrivateDenial(foreign, await foreign.text(), 404);
  expect(observed.calls.get).toBe(0);
});
