import assert from "node:assert/strict";
import test from "node:test";
import { filterOptionsByParent, normalizeFilterOptions, validFilterValue } from "../src/lib/record-filter-options";

test("shared filter options ignore null, empty, whitespace and duplicate values", () => {
  assert.deepEqual(normalizeFilterOptions([null, undefined, "", "  ", "A", "A", { value: "a", label: "Section A" }, { value: "a", label: "Duplicate id" }]), [
    { value: "A", label: "A" },
    { value: "a", label: "Section A" },
  ]);
});

test("distinct records with the same label remain selectable by stable id", () => {
  assert.deepEqual(normalizeFilterOptions([{ value: "section-1", label: "A" }, { value: "section-2", label: "A" }]), [
    { value: "section-1", label: "A" },
    { value: "section-2", label: "A" },
  ]);
});

test("section options can be restricted to the selected class and stale values resolve to All", () => {
  const sections = [{ _id: "one", classId: "class-a", name: "A" }, { _id: "two", classId: "class-b", name: "A" }];
  assert.deepEqual(filterOptionsByParent(sections, "class-a").map(section => section._id), ["one"]);
  assert.deepEqual(filterOptionsByParent(sections, "").map(section => section._id), ["one", "two"]);
  assert.equal(validFilterValue("stale", [{ value: "one" }]), "");
  assert.equal(validFilterValue("one", [{ value: "one" }]), "one");
});
