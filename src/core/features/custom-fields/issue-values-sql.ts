// Only current options of the issue's own team are searchable or displayed.
// Untyped legacy values and field IDs left behind by an issue move stay private.
export const issueFieldValues = `FROM custom_field_definitions field
  JOIN custom_field_options option ON option.field_id=field.id
  WHERE field.team_id=i.team_id AND field.type='single_select'
    AND option.id=json_extract(i.custom_fields_json,'$.'||field.id)`;
