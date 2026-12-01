import type { Context, Hono } from "hono";
import type { AppEnvironment } from "../../app/bindings";
import { readRequestJson } from "../../app/input";
import { createUlid } from "../../shared/ids";
import { IssueAccessError } from "../issues/access";
import { browseActor } from "../issues/browse-access";
import { requireIssueProjection } from "../issues/projection-access";
import { issueIdentifier } from "../links/schema";
import { customerDemandAccessSql, customerRequestWriteSql } from "./demand-sql";
import { addCustomerRequestSchema, canUseCustomerDemand, canWriteCustomerRequests } from "./schema";

const path = "/issues/:identifier/customer-requests";
const issueTeam = "FROM issues i JOIN teams t ON t.id=i.team_id";
const issueScope = `${issueTeam} WHERE i.id=? AND ${customerRequestWriteSql}`;

function customerRoute(handler: (c: Context<AppEnvironment>, identifier: string) => Promise<Response>) {
  return async (c: Context<AppEnvironment>) => {
    const identifier = issueIdentifier.safeParse(c.req.param("identifier"));
    if (!identifier.success || Object.keys(c.req.query()).length)
      return c.json({ error: "invalid_request" }, 400);
    try {
      return await handler(c, identifier.data);
    } catch (error) {
      if (!(error instanceof IssueAccessError)) throw error;
      return c.json({ error: error.code, message: error.message }, error.status);
    }
  };
}

export function addCustomerRequestRoutes(app: Hono<AppEnvironment>) {
  app.get(path, customerRoute(async (c, identifier) => {
    const db = c.env.DB, actor = c.get("operatorId");
    const issue = await requireIssueProjection(c, identifier);
    const access = await browseActor(db, actor);
    const [customers, requests] = await db.batch([
      db.prepare(`SELECT c.id,c.name,c.tier,c.annual_revenue AS annualRevenue
        ${issueTeam} JOIN customers c ON c.workspace_id=t.workspace_id
        WHERE i.id=? AND ${customerDemandAccessSql}
        AND (${customerRequestWriteSql} OR EXISTS(
          SELECT 1 FROM issue_customer_requests r WHERE r.issue_id=i.id AND r.customer_id=c.id
        )) ORDER BY c.name,c.id`).bind(issue.id, actor, actor),
      db.prepare(`SELECT r.id,r.customer_id AS customerId,r.body
        ${issueTeam} JOIN issue_customer_requests r ON r.issue_id=i.id
        JOIN customers c ON c.id=r.customer_id AND c.workspace_id=t.workspace_id
        WHERE i.id=? AND ${customerDemandAccessSql} ORDER BY r.created_at,r.id`).bind(issue.id, actor),
    ]);
    await requireIssueProjection(c, identifier);
    const current = await browseActor(db, actor, access.workspace_id);
    if (!canUseCustomerDemand(current.role) || canWriteCustomerRequests(access.role) !== canWriteCustomerRequests(current.role))
      return c.json({ error: "forbidden" }, 403);
    return c.json({ customers: customers.results, requests: requests.results });
  }));

  app.post(path, customerRoute(async (c, identifier) => {
    const input = addCustomerRequestSchema.safeParse(await readRequestJson(c.req.raw));
    if (!input.success)
      return c.json({ error: "invalid_request", message: "Choose a customer and enter the request. New customers need a name, tier, and annual revenue in whole USD." }, 400);
    const db = c.env.DB, actor = c.get("operatorId");
    const issue = await requireIssueProjection(c, identifier);
    const now = new Date();
    const id = createUlid(now);
    const customerId = "customerId" in input.data ? input.data.customerId : createUlid(now);
    const statements = [];
    if ("customer" in input.data) {
      const { name, tier, annualRevenue } = input.data.customer;
      statements.push(db.prepare(`INSERT INTO customers(id,workspace_id,name,tier,annual_revenue,created_at)
        SELECT ?,t.workspace_id,?,?,?,? ${issueScope}`)
        .bind(customerId, name, tier, annualRevenue, now.toISOString(), issue.id, actor));
    }
    statements.push(db.prepare(`INSERT INTO issue_customer_requests(id,issue_id,customer_id,actor_operator_id,body,created_at)
      SELECT ?,?,?,?,?,? ${issueScope}
      AND EXISTS(SELECT 1 FROM customers customer WHERE customer.id=? AND customer.workspace_id=t.workspace_id)`)
      .bind(id, issue.id, customerId, actor, input.data.body, now.toISOString(), issue.id, actor, customerId));
    const results = await db.batch(statements);
    if (!results.at(-1)?.meta.changes)
      return c.json({ error: "not_found", message: "The issue or customer is unavailable." }, 404);
    return c.json({ id, customerId }, 201);
  }));
}
