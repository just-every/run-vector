import { estimateChoices, estimateLabel, type EstimateScale } from "../../../shared/estimate-scale";

export function EstimateInput({ scale, label, value, onChange, disabled, autoFocus }: {
  scale: EstimateScale;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const props = { name: "estimate", "aria-label": label, value, disabled, autoFocus };
  if (scale === "points") {
    return <input {...props} type="number" min={1} max={100} step={1}
      onChange={event => onChange(event.target.value)} />;
  }
  const choices = estimateChoices[scale];
  return <select {...props} onChange={event => onChange(event.target.value)}>
    <option value="">No estimate</option>
    {value && !choices.some(choice => choice.points === Number(value)) &&
      <option value={value} disabled>{estimateLabel(scale, Number(value))}</option>}
    {choices.map(choice => <option key={choice.points} value={choice.points}>{choice.label}</option>)}
  </select>;
}
