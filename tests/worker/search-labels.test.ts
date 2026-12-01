import { expect, it } from "vitest";
import { setupAdministration } from "./administration-fixture";
import { invite, request } from "./base-auth-fixture";

it("[SEARCH-001] label searches follow current assignments, archive choice and team visibility", async () => {
  const { cookie, call, create, mutate, initial } = await setupAdministration();
  const labelName = "Supply check";
  const label = (await mutate("/settings/labels", "POST", {
    name: labelName, color: "#315d4d",
  })).labels.find(({ name }) => name === labelName)!;
  const visible = await create({ title: "Reconcile delivery", labelIds: [label.id] });
  const textOnly = await create({ title: labelName });
  const privateTeam = (await mutate("/settings/teams", "POST", {
    name: "Private operations", identifierPrefix: "PVTOPS", isPrivate: true,
  })).teams.find(({ identifierPrefix }) => identifierPrefix === "PVTOPS")!;
  const hidden = await create({ teamId: privateTeam.id, title: "Reconcile stock", labelIds: [label.id] });
  const member = await invite("label-reader@example.test", cookie);

  const search = async (query: string, session = cookie, archived = false) => {
    const response = await request(
      "/api/search?" + new URLSearchParams({ q: query, includeArchived: String(archived) }),
      "GET", undefined, session,
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { issues: { id: string }[] }).issues.map(({ id }) => id);
  };
  expect(await search("label:supply check")).toEqual(expect.arrayContaining([visible.id, hidden.id]));
  expect(await search("label:supply check", member)).toEqual([visible.id]);
  expect(await search("label:supply", member)).toEqual([]);
  const textMatches = await search(labelName, member);
  expect(textMatches).toHaveLength(2);
  expect(textMatches).toEqual(expect.arrayContaining([textOnly.id, visible.id]));

  const renamed = await call("/settings/labels/" + label.id, "PATCH", { name: "Delivery check" });
  expect(renamed.status).toBe(200);
  expect(await search("label:Supply check")).toEqual([]);
  expect(await search("label:Delivery check", member)).toEqual([visible.id]);

  await mutate("/settings/teams/" + initial.teams[0].id, "PATCH", { archived: true });
  expect(await search("label:Delivery check", member)).toEqual([]);
  expect(await search("label:Delivery check", member, true)).toEqual([visible.id]);
});
