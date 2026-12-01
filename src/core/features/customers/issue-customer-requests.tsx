import { useState, type FormEvent } from "react";
import { fetchJson, useApiResource } from "../../app/api-client";
import { useHydrated } from "../../app/initial-resources";
import {
  customerRequestReceipt,
  customerTierNames,
  customerTiers,
  formatCustomerRevenue,
  issueCustomerRequestsSchema,
  maxAnnualRevenue,
} from "./schema";

type Props = {
  identifier: string;
  writable: boolean;
  onChanged: () => void;
};

export function IssueCustomerRequests(props: Props) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="secondary-section" onToggle={event => {
      if (event.currentTarget.open) setOpened(true);
    }}>
      <summary>Customer requests</summary>
      {opened && <CustomerRequestsContent {...props} />}
    </details>
  );
}

function CustomerRequestsContent({ identifier, writable, onChanged }: Props) {
  const url = `/api/issues/${identifier}/customer-requests`;
  const resource = useApiResource(url, issueCustomerRequestsSchema, undefined, { abortPendingOnDispose: false });
  const hydrated = useHydrated();
  const [customerId, setCustomerId] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function addRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const customer = customerId ? { customerId } : {
      customer: {
        name: fields.get("name"),
        tier: fields.get("tier"),
        annualRevenue: Number(fields.get("annualRevenue")),
      },
    };
    setSaving(true);
    setError(undefined);
    try {
      const receipt = await fetchJson(url, customerRequestReceipt, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...customer, body }),
      });
      setCustomerId(receipt.customerId);
      setBody("");
      resource.refreshAfterMutation();
      onChanged();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {resource.error && <p role="alert">Could not load customer requests. <button onClick={resource.reload}>Retry</button></p>}
      {resource.loading && !resource.data && <p role="status">Loading customer requests…</p>}
      {resource.data && (
        <>
          {resource.data.requests.length > 0 && <ul className="activity-list">
            {resource.data.requests.map(request => {
              const customer = resource.data!.customers.find(c => c.id === request.customerId)!;
              return (
                <li key={request.id}>
                  <strong>{customer.name}</strong>
                  <span>{customerTierNames[customer.tier]} · {formatCustomerRevenue(customer.annualRevenue)} annual revenue</span>
                  <p>{request.body}</p>
                </li>
              );
            })}
          </ul>}
          {writable && <form className="issue-customer-form" onSubmit={addRequest}>
            <fieldset disabled={saving || !hydrated}>
              <legend>Add customer request</legend>
              <label>Customer
                <select aria-label="Customer" value={customerId} onChange={event => setCustomerId(event.target.value)}>
                  <option value="">New customer</option>
                  {resource.data.customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
                </select>
              </label>
              {!customerId && <>
                <label>Customer name <input name="name" required maxLength={120} /></label>
                <label>Customer tier
                  <select aria-label="Customer tier" name="tier" defaultValue="starter">
                    {customerTiers.map(tier => <option key={tier} value={tier}>{customerTierNames[tier]}</option>)}
                  </select>
                </label>
                <label>Annual revenue (USD)
                  <input name="annualRevenue" type="number" min={0} max={maxAnnualRevenue} step={1} required />
                </label>
              </>}
              <label>Request <textarea required maxLength={8000} value={body} onChange={event => setBody(event.target.value)} /></label>
              <button type="submit">{saving ? "Saving…" : "Add request"}</button>
            </fieldset>
            {error && <p role="alert">{error}</p>}
          </form>}
        </>
      )}
    </>
  );
}
