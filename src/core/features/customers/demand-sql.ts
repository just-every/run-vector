import { roles } from "../roles/matrix";
import { canUseCustomerDemand, canWriteCustomerRequests } from "./schema";

function accessSql(admits: (role: string) => boolean) {
  const admittedRoles = roles.filter(admits).map(role => "'" + role + "'").join(",");
  return `EXISTS(SELECT 1 FROM operators reader WHERE reader.id=?
    AND reader.workspace_id=t.workspace_id AND reader.removed_at IS NULL AND reader.role IN (${admittedRoles}))`;
}

export const customerDemandAccessSql = accessSql(canUseCustomerDemand);
export const customerRequestWriteSql = accessSql(canWriteCustomerRequests);

const requestingCustomers = `FROM customers customer
  WHERE customer.workspace_id=t.workspace_id AND customer.id IN (
    SELECT request.customer_id FROM issue_customer_requests request WHERE request.issue_id=i.id
  )`;

export const customerTierSql = `(${customerDemandAccessSql} AND EXISTS(
  SELECT 1 ${requestingCustomers} AND customer.tier=?
))`;

export const customerDemandMetricsSql = `CASE WHEN ${customerDemandAccessSql} THEN (
  SELECT json_object('count',COUNT(*),'annualRevenue',COALESCE(SUM(customer.annual_revenue),0))
  ${requestingCustomers}
) END`;
