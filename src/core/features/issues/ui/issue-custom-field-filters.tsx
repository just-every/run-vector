import type { CustomField } from "../../custom-fields/schema";
import type { IssueListQuery } from "../list-schema";

export type IssueFieldChoice = Pick<CustomField, "id" | "teamId" | "name" | "options">;

export function IssueCustomFieldFilters({ fields, query, onChange }: {
  fields: IssueFieldChoice[];
  query: IssueListQuery;
  onChange: (change: Partial<IssueListQuery>) => void;
}) {
  if (!fields.length && !query.customField) return null;
  const selected = fields.find((field) => field.id === query.customField);
  const multiple = query.customFieldOperator === "any_of";
  const selectedOptions = query.customFieldOptions ? query.customFieldOptions.split(",") : [];
  const choices = selected?.options ?? [];
  return (
    <>
      <label>
        Custom field
        <select aria-label="Custom field" value={query.customField} onChange={(event) => onChange({
          customField: event.target.value, customFieldOperator: "is", customFieldOptions: "",
        })}>
          <option value="">None</option>
          {fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}
          {query.customField && !selected && <option value={query.customField}>Selected field unavailable</option>}
        </select>
      </label>
      {selected && (
        <>
          <label>
            Custom field operator
            <select aria-label="Custom field operator" value={query.customFieldOperator} onChange={(event) => {
              const operator = event.target.value as IssueListQuery["customFieldOperator"];
              onChange({
                customFieldOperator: operator,
                customFieldOptions: operator !== "any_of" && selectedOptions.length > 1 ? "" : query.customFieldOptions,
              });
            }}>
              <option value="is">Is</option>
              <option value="is_not">Is not</option>
              <option value="any_of">Any of</option>
            </select>
          </label>
          <label>
            {multiple ? "Custom field options" : "Custom field option"}
            <select
              aria-label={multiple ? "Custom field options" : "Custom field option"}
              key={String(multiple)}
              multiple={multiple}
              value={multiple ? selectedOptions : query.customFieldOptions}
              onChange={(event) => onChange({
                customFieldOptions: Array.from(event.target.selectedOptions, (option) => option.value).join(","),
              })}
            >
              {!multiple && <option value="">All values</option>}
              {choices.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
              {selectedOptions.filter((id) => !choices.some((option) => option.id === id)).map((id) => (
                <option key={id} value={id}>Selected option unavailable</option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  );
}
