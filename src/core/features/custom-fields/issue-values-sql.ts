// Correlate with the visible issue (i) and its team (t). Compare stored keys
// literally so restored field identities do not become JSON path expressions.
export const issueFieldValues = `FROM json_each(i.custom_fields_json) assigned
  JOIN custom_field_definitions field ON field.id=assigned.key
  JOIN custom_field_options option ON option.field_id=field.id
  WHERE field.team_id=t.id AND field.workspace_id=t.workspace_id
    AND field.type='single_select' AND assigned.type='text' AND option.id=assigned.atom`;
