import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { createUlid } from "../../src/core/shared/ids";
import { issueListSchema } from "../../src/core/features/issues/list-schema";
import { issueCustomerRequestsSchema, customerRequestReceipt } from "../../src/core/features/customers/schema";
import { savedViewSchema } from "../../src/core/features/views/schema";
import { invite, request } from "./base-auth-fixture";
import { beforeCommit } from "./removal-interleaving";
import { roleWorkspace } from "./role-fixture";

it("[CUST-002] ranks unique customers by count and revenue and reopens a shared tier view with current team access", async () => {
  const { people: { owner }, member, guest, team } = await roleWorkspace();
  const title = "Synthetic customer demand";
  async function json(response: Response, status = 200) {
    expect(response.status, await response.clone().text()).toBe(status);
    return response.json();
  }
  const privateTeam = (await json(await owner.call("/settings/teams", "POST", {
    name: title, identifierPrefix: "DEMAND", isPrivate: true,
  }))).teams.find((team: { name: string }) => team.name === title);
  async function issue(suffix: string, teamId: string) {
    const created = await json(await owner.call("/issues", "POST", {
      teamId, title: title + " " + suffix,
    }), 201);
    return created.identifier as string;
  }
  // Create these in an order different from the revenue rank.
  const low = await issue("low", team.id);
  const high = await issue("high", privateTeam.id);
  const medium = await issue("medium", team.id);
  const requests = (identifier: string) => `/issues/${identifier}/customer-requests`;
  async function record(identifier: string, name: string, tier: string, annualRevenue: number) {
    return customerRequestReceipt.parse(await json(await owner.call(requests(identifier), "POST", {
      customer: { name, tier, annualRevenue }, body: name + " needs this improvement.",
    }), 201));
  }
  await record(low, "Cedar", "growth", 10000);
  await record(high, "Alder", "enterprise", 120000);
  const { customerId } = await record(medium, "Birch", "enterprise", 45000);
  await record(medium, "Maple", "growth", 45000);

  async function list(reader: typeof owner, query: Record<string, string | number> = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ q: title, ...query })) params.set(key, String(value));
    return issueListSchema.parse(await json(await reader.call("/issues?" + params)));
  }
  const ranking = (data: Awaited<ReturnType<typeof list>>) =>
    data.issues.map(issue => ({ id: issue.identifier, ...issue.customerDemand }));
  const expected = [
    { id: high, count: 1, annualRevenue: 120000 },
    { id: medium, count: 2, annualRevenue: 90000 },
    { id: low, count: 1, annualRevenue: 10000 },
  ];
  const original = await list(owner, { sort: "customer-revenue" });
  expect(ranking(original)).toEqual(expected);
  await json(await owner.call(requests(medium), "POST", { customerId, body: "A second request from Birch." }), 201);
  const stored = issueCustomerRequestsSchema.parse(await json(await owner.call(requests(medium))));
  expect(stored.requests.filter(request => request.customerId === customerId)).toHaveLength(2);
  expect(ranking(await list(owner, { sort: "customer-revenue" }))).toEqual(expected);
  const stalePage = await owner.call("/issues?" + new URLSearchParams({
    q: title, sort: "customer-revenue", offset: "50", revision: original.revision,
  }));
  expect((await json(stalePage, 409)).error).toBe("pagination_invalidated");
  expect((await list(owner, { sort: "customer-count" })).issues[0].identifier).toBe(medium);

  const query = { q: title, customerTier: "enterprise", sort: "customer-revenue" };
  const view = savedViewSchema.parse(await json(await owner.call("/views", "POST", {
    name: "Enterprise customer demand", isShared: true, query,
  }), 201));
  expect(ranking(await list(owner, view.query))).toEqual(expected.slice(0, 2));
  const reopened = savedViewSchema.parse(await json(await member.call("/views/" + view.id)));
  expect(reopened.query).toMatchObject(query);
  expect(ranking(await list(member, reopened.query))).toEqual([expected[1]]);
  expect((await member.call(requests(high))).status).toBe(404);
  await json(await owner.call(`/settings/teams/${privateTeam.id}/members/${member.id}`, "PUT", { role: "member" }));
  expect(ranking(await list(member, reopened.query))).toEqual(expected.slice(0, 2));
  await json(await owner.call(`/settings/teams/${privateTeam.id}/members/${member.id}`, "DELETE"));
  expect(ranking(await list(member, reopened.query))).toEqual([expected[1]]);
  expect((await guest.call(requests(medium))).status).toBe(403);
  expect((await guest.call("/issues?customerTier=enterprise")).status).toBe(403);
  expect((await guest.call("/issues?sort=customer-revenue")).status).toBe(403);
  expect((await list(guest)).issues.every(issue => issue.customerDemand === undefined)).toBe(true);

  const otherCustomer = createUlid(new Date());
  // Native sign-in admits one workspace per installation. Introduce a foreign
  // customer after admission to exercise the transaction's workspace fence.
  const DB = beforeCommit(sql => sql.includes("INSERT INTO issue_customer_requests"), async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES('other-demand-workspace','Other workspace','UTC','now','now')"),
      env.DB.prepare("INSERT INTO customers(id,workspace_id,name,tier,annual_revenue,created_at) VALUES(?,'other-demand-workspace','Other customer','enterprise',999999,'now')").bind(otherCustomer),
    ]);
  });
  const foreign = await request("/api" + requests(medium), "POST", { customerId: otherCustomer, body: "Foreign request" }, owner.cookie, { DB });
  expect(foreign.status, await foreign.clone().text()).toBe(404);
  expect(await env.DB.prepare("SELECT 1 FROM issue_customer_requests WHERE customer_id=?").bind(otherCustomer).first()).toBeNull();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM customers WHERE id=?").bind(otherCustomer),
    env.DB.prepare("DELETE FROM workspace_settings WHERE id='other-demand-workspace'"),
  ]);
  const localRecords = issueCustomerRequestsSchema.parse(await json(await owner.call(requests(medium))));
  expect(localRecords.requests).toEqual(stored.requests);
  expect(ranking(await list(member, reopened.query))).toEqual([expected[1]]);

  const viewerCookie = await invite("demand-viewer@vector.test", owner.cookie, "viewer");
  const visibleCustomer = issueCustomerRequestsSchema.parse(await json(await request(
    "/api" + requests(medium), "GET", undefined, viewerCookie,
  )));
  expect(visibleCustomer.customers.map(customer => customer.name)).toEqual(["Birch", "Maple"]);
  expect((await request("/api" + requests(medium), "POST", { customerId, body: "Write by Viewer" }, viewerCookie)).status).toBe(403);
});
