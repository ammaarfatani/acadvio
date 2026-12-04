export interface ImportValidationColumn {
  key: string;
  label: string;
  type?: "string" | "number" | "date" | "boolean" | "enum" | "email";
  dropdownOptions?: string[];
}

/** Validates a spreadsheet cell using the same metadata used to build its template. */
export function validateImportValue(column: ImportValidationColumn, value: string): string[] {
  if (!value) return [];

  const errors: string[] = [];
  if (value.length > 2000) errors.push(`${column.label} exceeds 2,000 characters.`);

  if (column.type === "number" && !Number.isFinite(Number(value))) {
    errors.push(`${column.label} must be a valid number.`);
  }

  if (column.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    errors.push(`${column.label} must be a valid email address.`);
  }

  if (column.type === "date") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const date = match ? new Date(`${value}T00:00:00.000Z`) : undefined;
    if (!match || !date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      errors.push(`${column.label} must be a real date in YYYY-MM-DD format.`);
    }
  }

  if (column.dropdownOptions?.length) {
    const normalized = value.toLocaleLowerCase();
    if (!column.dropdownOptions.some(option => option.toLocaleLowerCase() === normalized)) {
      errors.push(`${column.label} must be one of: ${column.dropdownOptions.join(", ")}.`);
    }
  }

  return errors;
}
