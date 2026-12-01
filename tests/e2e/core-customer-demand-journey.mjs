import { expect } from "@playwright/test";
import { navigate } from "./collaboration-navigation.mjs";
import { inviteReader, readerApi } from "./role-reader-support.mjs";

export async function customerDemandJourney({ page, context, base, state, sql, record }) {
  const owner = readerApi(page, base);
  const marker = "Synthetic customer demand " + Date.now();
  const team = (await owner("/options")).teams[0];
  const privateTeam = (await owner("/settings/teams", "POST", {
    name: marker, identifierPrefix: "CUSTOMPRIV", isPrivate: true,
  })).teams.find(team => team.name === marker);
  const issue = (teamId, suffix) => owner("/issues", "POST", { teamId, title: marker + " " + suffix }, 201);
  const high = await issue(privateTeam.id, "high");
  const medium = await issue(team.id, "medium");
  const low = await issue(team.id, "low");

  const requests = (issue) => "/issues/" + issue.identifier + "/customer-requests";
  for (const [item, name, tier, annualRevenue] of [
    [high, "Alder", "enterprise", 120000],
    [low, "Cedar", "growth", 10000],
  ]) {
    await owner(requests(item), "POST", {
      customer: { name, tier, annualRevenue }, body: name + " request",
    }, 201);
  }
  await navigate(page, base + "/app/issues/" + medium.identifier);
  await page.locator("summary").filter({ hasText: "Customer requests" }).click();
  await page.getByLabel("Customer name", { exact: true }).fill("Birch");
  await page.getByLabel("Customer tier", { exact: true }).selectOption("enterprise");
  await page.getByLabel("Annual revenue (USD)", { exact: true }).fill("45000");
  await page.getByLabel("Request", { exact: true }).fill("Birch first request");
  await page.getByRole("button", { name: "Add request", exact: true }).click();
  await expect(page.getByText("Birch first request", { exact: true })).toBeVisible();
  await page.getByLabel("Request", { exact: true }).fill("Birch second request");
  await page.getByRole("button", { name: "Add request", exact: true }).click();
  await expect(page.getByText("Birch second request", { exact: true })).toBeVisible();

  const rows = (page) => page.locator(".issues-row .issues-identifier");
  await navigate(page, base + "/app/issues?" + new URLSearchParams({ q: marker, sort: "oldest" }));
  await page.getByLabel("Sort", { exact: true }).selectOption("customer-revenue");
  await expect(rows(page)).toHaveText([high.identifier, medium.identifier, low.identifier]);
  const mediumRow = page.locator("#issue-row-" + medium.identifier);
  await expect(mediumRow).toContainText("$45,000");
  await expect(mediumRow).toContainText("Customer count: 1");

  await page.getByLabel("Customer tier", { exact: true }).selectOption("enterprise");
  await expect(rows(page)).toHaveText([high.identifier, medium.identifier]);
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await page.getByLabel("View name", { exact: true }).fill(marker);
  await page.getByLabel("Shared with workspace", { exact: true }).check();
  await page.getByRole("button", { name: "Create view", exact: true }).click();
  await page.waitForURL(url => url.pathname.startsWith("/app/views/"));
  const sharedView = page.url();
  const reader = await inviteReader({
    owner: page, browser: context.browser(), runtime: { base, state, sql },
    name: marker, email: "customer-demand-" + Date.now() + "@vector.test", role: "member",
  });
  try {
    await navigate(reader.page, sharedView);
    await expect(reader.page.getByLabel("Customer tier", { exact: true })).toHaveValue("enterprise");
    await expect(reader.page.getByLabel("Sort", { exact: true })).toHaveValue("customer-revenue");
    await expect(rows(reader.page)).toHaveText([medium.identifier]);
  } finally {
    await reader.context.close();
  }
  record("CUST-002", "Manually entered customer revenue ranks three issues. A second request from Birch leaves its count and revenue unchanged. A Member opening the saved Enterprise view sees only visible issues.");
}
