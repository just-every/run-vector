import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { sendUpdateReminders } from "../../src/core/features/updates/scheduled";
import { contractTitle } from "../contract-tags";
import { setupAdministration } from "./administration-fixture";
import {
  archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn,
} from "./http-archive-fixture";

const tables = ["update_schedules", "status_updates", "update_reminders"];
const afterDays = (days: number) => new Date(Date.now() + days * 86_400_000);
const reminderRows = (db: D1Database) => Promise.all(tables.map(async table =>
  (await db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all()).results,
));

it(contractTitle("AUTO-005 DATA-001",
  "native archives restore update schedules, posted Markdown and read reminder receipts exactly"),
  { timeout: 120_000 }, async () => {
    const f = await setupAdministration();
    const created = await f.call("/initiatives", "POST", { name: "Archive update", ownerOperatorId: f.owner });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };
    const path = "/initiatives/" + id + "/updates";
    const schedule = { cadence: "weekly", weekday: 1 };
    const update = { status: "at-risk", body: "Portable update with **formatting**." };
    expect((await f.call(path + "/schedule", "PUT", schedule)).status).toBe(200);
    expect((await f.call(path, "POST", update)).status).toBe(201);
    await sendUpdateReminders({ DB: env.DB }, afterDays(21));
    const receipt = await env.DB.prepare("SELECT id FROM update_reminders WHERE subject_id=?")
      .bind(id).first<string>("id");
    expect(receipt).toBeTruthy();
    expect((await f.call("/notifications/" + receipt + "/read", "POST")).status).toBe(200);

    const expected = await reminderRows(env.DB);
    expect(expected.map(rows => rows.length)).toEqual([1, 1, 1]);
    expect(expected[2][0].read_at).toEqual(expect.any(String));
    const records = await httpExport(f.call);
    expect(tables.map(table => archiveRows(records, table))).toEqual(expected);

    const bootstrap = await freshTarget();
    const job = await stageArchive(records, bootstrap);
    const finalized = await targetCall("/api/portability/imports/" + job + "/finalize", "POST", finalBody(records), bootstrap);
    expect(finalized.status, await finalized.clone().text()).toBe(200);

    const target = destination.ARCHIVE_TARGET_DB;
    expect(await reminderRows(target)).toEqual(expected);
    await sendUpdateReminders({ DB: target }, afterDays(35));
    expect(await reminderRows(target)).toEqual(expected);
    const historical = await targetSignIn();
    const restored = await targetCall("/api" + path, "GET", undefined, historical);
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ schedule, updates: [update] });
  });
