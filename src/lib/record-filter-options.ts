export type FilterOption = string | { value: string; label: string };

export type RecordFilter = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options?: Array<FilterOption | null | undefined> | null;
};

/** De-duplicate values without collapsing distinct database records that share a label. */
export function normalizeFilterOptions(options: RecordFilter["options"]): Array<{ value: string; label: string }> {
  const seen = new Set<string>();
  const normalized: Array<{ value: string; label: string }> = [];
  for (const option of options || []) {
    if (option == null) continue;
    const value = typeof option === "string" ? option.trim() : typeof option.value === "string" ? option.value.trim() : "";
    if (!value || seen.has(value)) continue;
    const label = typeof option === "string" ? value : typeof option.label === "string" && option.label.trim() ? option.label.trim() : value;
    seen.add(value);
    normalized.push({ value, label });
  }
  return normalized;
}

export function filterOptionsByParent<T extends { classId?: unknown; name?: unknown }>(options: T[], classId: string) {
  return !classId ? options : options.filter(option => String(option.classId ?? "") === classId);
}

export function validFilterValue(value: unknown, options: Array<{ value: string }>) {
  const normalized = typeof value === "string" ? value : "";
  return normalized === "" || options.some(option => option.value === normalized) ? normalized : "";
}
