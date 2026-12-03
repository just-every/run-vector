import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import readCompanyContent, { companyInput } from '../src/core/features/first-run/company-content.mjs';

const modulePath = normalizePath(fileURLToPath(new URL('../src/core/features/first-run/company-content.mjs', import.meta.url)));

export function companyContentInput(): Plugin {
  return {
    name: 'vector:company-content',
    enforce: 'pre',
    load(id) {
      if (id.split('?', 1)[0] !== modulePath) return;
      if (this.environment.config.consumer !== 'server')
        this.error('Company first-run input is available only to the server.');
      this.addWatchFile(fileURLToPath(companyInput));
      return `export default () => (${JSON.stringify(readCompanyContent())});`;
    },
  };
}
