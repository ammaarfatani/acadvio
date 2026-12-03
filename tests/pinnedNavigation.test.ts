import assert from "node:assert/strict";
import test from "node:test";
import { eligiblePinnedNavigationIds, pinnedNavigationId, pinnedNavigationScopeKey, sanitizePinnedNavigationIds } from "../src/lib/pinned-navigation";

test("pinned navigation eligibility follows portal role, permissions, and subscription plan", () => {
  const starterFinance = eligiblePinnedNavigationIds({ role: "FINANCE", permissions: [], plan: "STARTER" });
  assert.ok(!starterFinance.includes(pinnedNavigationId("FINANCE", "/collection")));
  const finance = eligiblePinnedNavigationIds({ role: "FINANCE", permissions: [], plan: "PROFESSIONAL" });
  assert.ok(finance.includes(pinnedNavigationId("FINANCE", "/collection")));

  const parent = eligiblePinnedNavigationIds({ role: "PARENT", permissions: [], plan: "PROFESSIONAL" });
  assert.ok(parent.includes(pinnedNavigationId("PARENT", "/fees")));
  assert.ok(!parent.includes(pinnedNavigationId("FINANCE", "/collection")));

  const admin = eligiblePinnedNavigationIds({ role: "SCHOOL_ADMIN", permissions: ["fees.view", "fees.collect", "organization.manage"], plan: "PROFESSIONAL" });
  assert.ok(admin.includes(pinnedNavigationId("SCHOOL_ADMIN", "/finance/collection")));
  assert.ok(!admin.includes(pinnedNavigationId("SCHOOL_ADMIN", "/organization/branches")));
});

test("pinned navigation preserves ordering while filtering unknown and duplicate items", () => {
  const eligible = eligiblePinnedNavigationIds({ role: "TEACHER", permissions: [], plan: "PROFESSIONAL" });
  const first = pinnedNavigationId("TEACHER", "/marks");
  const second = pinnedNavigationId("TEACHER", "/timetable");
  assert.deepEqual(sanitizePinnedNavigationIds([second, first, second, "FINANCE:/collection"], eligible), [second, first]);
});

test("pinned navigation is capped so persisted preferences cannot overwhelm the sidebar", () => {
  assert.deepEqual(sanitizePinnedNavigationIds(["a", "b", "c"], ["a", "b", "c"], 2), ["a", "b"]);
});

test("navigation preference storage scopes differ by portal, tenant, organization, and branch", () => {
  const base = { role: "SCHOOL_ADMIN" as const, schoolId: "school-a", organizationId: "org-a", branchId: "branch-a" };
  assert.notEqual(pinnedNavigationScopeKey(base), pinnedNavigationScopeKey({ ...base, role: "FINANCE" }));
  assert.notEqual(pinnedNavigationScopeKey(base), pinnedNavigationScopeKey({ ...base, schoolId: "school-b" }));
  assert.notEqual(pinnedNavigationScopeKey(base), pinnedNavigationScopeKey({ ...base, branchId: "branch-b" }));
});
