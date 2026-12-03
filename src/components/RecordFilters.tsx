"use client";

import { Search } from "lucide-react";
import { normalizeFilterOptions, RecordFilter, validFilterValue } from "@/lib/record-filter-options";
const input = "finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-800 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100";

export function matchesRecordSearch(values: unknown[], query: string) {
  const text = values.filter(value => value != null).join(" ").toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).every(word => text.includes(word));
}

export function RecordFilters({ search, onSearch, placeholder, count, total, filters = [], onReset, responsiveGrid = false }: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  count: number;
  total: number;
  filters?: RecordFilter[];
  onReset: () => void;
  responsiveGrid?: boolean;
}) {
  const safeFilters = Array.isArray(filters) ? filters.filter((filter): filter is RecordFilter => Boolean(filter && typeof filter.label === "string")) : [];
  return (
    <section aria-label="Search and filters" className="print:hidden overflow-visible rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
      <div className={`finance-filter-toolbar ${responsiveGrid ? "finance-filter-toolbar--wide" : ""}`}>
        <label className="finance-filter-field">
          Search
          <div className="relative">
            <Search size={17} className="pointer-events-none absolute left-3 top-[13px] text-zinc-400" />
            <input type="search" value={search} onChange={event => onSearch(event.target.value)} placeholder={placeholder} className={input + " pl-10"} />
          </div>
        </label>
        {safeFilters.map(filter => {
          const options = normalizeFilterOptions(filter.options);
          const value = validFilterValue(filter.value, options);
          return <label key={filter.label} className="finance-filter-field">
            {filter.label}
          <select value={value} onChange={event => filter.onChange(event.target.value)} className={input + " truncate"}>
              <option value="">All {filter.label.toLowerCase() === "status" ? "statuses" : filter.label.toLowerCase() === "class" ? "classes" : filter.label.toLowerCase() + "s"}</option>
              {options.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>;
        })}
        <button type="button" onClick={onReset} className="finance-filter-clear">Clear filters</button>
      </div>
      <p role="status" className="mt-3 text-xs text-zinc-500">Showing {count} of {total} loaded records{count === 0 ? " · No matches. Try changing your search or filters." : ""}</p>
    </section>
  );
}
