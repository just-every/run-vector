import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { bootstrapOwner, createAdminRuntime } from "./admin-runtime-support.mjs";
import { withOperatorClient } from "./operator-request.mjs";

const runtime = createAdminRuntime(1440, [], { port: 15972, inspectorPort: 15973 });
const { base } = runtime;
let browser;

async function sendFile(editor, action, name, type = "image/png") {
  await editor.evaluate(async (field, { action, name, type }) => {
    const transfer = new DataTransfer();
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 360;
    canvas.getContext("2d").fillRect(24, 24, 672, 312);
    const blob = type === "image/png" ? await new Promise(resolve => canvas.toBlob(resolve)) : "<svg/>";
    transfer.items.add(new File([blob], name, { type }));
    field.focus();
    const insertion = field.value.indexOf(" after");
    field.setSelectionRange(insertion, insertion);
    if (action === "paste") {
      field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
    } else {
      field.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
      field.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { action, name, type });
}

try {
  runtime.initialize();
  await runtime.start();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await bootstrapOwner(page, runtime);
  const issue = await withOperatorClient(context, async client => {
    const { teams } = await (await client.get(base + "/api/settings/administration")).json();
    const created = await client.post(base + "/api/issues", {
      headers: { Origin: base },
      data: { teamId: teams[0].id, title: "Inline screenshot review", description: "Before after" },
    });
    assert.equal(created.status(), 201, await created.text());
    return created.json();
  });
  const href = `${base}/app/issues/${issue.identifier}`;
  await page.goto(href);
  await page.getByRole("button", { name: "Edit issue", exact: true }).click();
  const description = page.getByRole("textbox", { name: "Description", exact: true });
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  const uploadUrl = `${base}/api/issues/${issue.identifier}/files`;
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(uploadUrl, async route => {
    await hold;
    await route.continue();
  }, { times: 1 });
  try {
    await sendFile(description, "paste", "clipboard.png");
    await expect(page.getByRole("progressbar", { name: "Uploading clipboard.png" })).toBeVisible();
    await expect(description).toHaveValue("Before[Uploading image…] after");
    await expect(save).toBeDisabled();
  } finally {
    release();
  }
  await expect(description).toHaveValue(/Before!\[clipboard\.png\]\(attachment:[A-Z0-9]+\) after/);
  await save.click();

  const comment = page.getByRole("textbox", { name: "Add a comment", exact: true });
  await comment.fill("Comment before after");
  await sendFile(comment, "drop", "refused.svg", "image/svg+xml");
  await expect(page.getByRole("alert").filter({ hasText: "refused.svg" })).toBeVisible();
  await expect(comment).toHaveValue("Comment before after");
  await expect(page.locator(".issue-files summary")).toHaveText("Files · 1");
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  await page.getByRole("button", { name: "Edit comment", exact: true }).click();
  const editingComment = page.getByRole("textbox", { name: "Edit comment", exact: true });
  await sendFile(editingComment, "drop", "dropped.png");
  await expect(editingComment).toHaveValue(/Comment before!\[dropped\.png\]\(attachment:[A-Z0-9]+\) after/);
  await page.getByRole("button", { name: "Save comment", exact: true }).click();

  const descriptionBody = page.locator(".issue-description .safe-markdown");
  const commentBody = page.locator(".comment-body .safe-markdown");
  await expect(commentBody.getByRole("img", { name: "dropped.png" })).toBeVisible();
  for (const [width, height] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.reload();
    for (const [body, name, before] of [
      [descriptionBody, "clipboard.png", "Before"],
      [commentBody, "dropped.png", "Comment before"],
    ]) {
      const image = body.getByRole("img", { name, exact: true });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(720);
      assert.ok((await image.boundingBox()).width <= (await body.boundingBox()).width);
      const placement = await image.evaluate(img => {
        const range = document.createRange();
        range.setStartBefore(img);
        range.setEndAfter(img);
        const paragraph = img.closest("p");
        const before = range.cloneRange();
        before.setStart(paragraph, 0);
        before.setEndBefore(img);
        const after = range.cloneRange();
        after.setStartAfter(img);
        after.setEnd(paragraph, paragraph.childNodes.length);
        return [before.toString(), after.toString()];
      });
      assert.deepEqual(placement, [before, " after"]);
    }
    await expect(page.locator(".issue-files summary")).toHaveText("Files · 2");
  }
  console.log("[ISSUE-024] Pasted and dropped screenshots load at their saved insertion points after reload at desktop and phone widths. A refused SVG leaves the draft and file count unchanged.");
} finally {
  await browser?.close();
  await runtime.stop();
}
