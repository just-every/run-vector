import { estimateChoices, estimateScales, scaleNames } from '../../../../shared/estimate-scale';
import type { Administration } from '../../../administration/schema';
import { useAdministrationCall } from '../admin/administration';
import { SelectField } from '../fields/select-field';

const options = estimateScales.map(value => ({ value, label: scaleNames[value] }));
const sizes = estimateChoices.tshirt.map(choice => `${choice.label} = ${choice.points}`).join(', ');

export function TeamEstimateScale({ team, editable }: { team: Administration['teams'][number]; editable: boolean }) {
  const call = useAdministrationCall();
  if (team.estimateScale === null) return null;
  return <section className="team-block" aria-label="Estimates">
    {editable
      ? <SelectField label="Estimate scale" value={team.estimateScale} options={options}
          hint={team.estimateScale === 'tshirt' ? `Cycle points: ${sizes}.` : undefined}
          save={estimateScale => call(`/api/settings/teams/${team.id}`, 'PATCH', { estimateScale })} />
      : <dl className="plain-values"><div><dt>Estimate scale</dt><dd>{scaleNames[team.estimateScale]}</dd></div></dl>}
  </section>;
}
