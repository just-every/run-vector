import { z } from "zod";
import { matrix, type Role } from "../roles/matrix";

export const customerTiers = ["enterprise", "growth", "starter"] as const;
export const customerTierNames = {
  enterprise: "Enterprise",
  growth: "Growth",
  starter: "Starter",
};
export const maxAnnualRevenue = 1_000_000_000_000;

export function canUseCustomerDemand(role: string | undefined) {
  return role !== undefined && matrix["customers.read"].cells[role as Role] === "yes";
}

export function canWriteCustomerRequests(role: string | undefined) {
  return role !== undefined && matrix["customers.write"].cells[role as Role] === "yes";
}

export const formatCustomerRevenue = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
}).format;

export const customerCountSort = "customer-count";
export const customerRevenueSort = "customer-revenue";

const customerDetails = z.object({
  name: z.string().trim().min(1).max(120),
  tier: z.enum(customerTiers),
  annualRevenue: z.number().int().min(0).max(maxAnnualRevenue),
});
const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const requestBody = z.string().trim().min(1).max(8000);
export const addCustomerRequestSchema = z.union([
  z.strictObject({ customerId: id, body: requestBody }),
  z.strictObject({ customer: customerDetails.strict(), body: requestBody }),
]);
export const customerRequestReceipt = z.object({ id, customerId: id });
export const issueCustomerRequestsSchema = z.object({
  customers: z.array(customerDetails.extend({ id })),
  requests: z.array(z.object({ id, customerId: id, body: requestBody })),
});
