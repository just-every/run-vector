import { readFileSync } from 'node:fs';

export const companyInput = new URL('../../../first-run.json', import.meta.url);

export default function readCompanyContent() {
  return JSON.parse(readFileSync(companyInput, 'utf8')).content;
}
