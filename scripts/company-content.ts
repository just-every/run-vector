import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const moduleId = 'virtual:vector-company-content';
const resolvedId = '\0' + moduleId;
const input = fileURLToPath(new URL('../src/first-run.json', import.meta.url));

export function companyContentInput(): Plugin {
  return {
    name: 'vector:company-content',
    resolveId(id) {
      if (id === moduleId) return resolvedId;
    },
    load(id) {
      if (id !== resolvedId) return;
      if (this.environment.config.consumer !== 'server')
        this.error('Company first-run input is available only to the server.');
      this.addWatchFile(input);
      const { content } = JSON.parse(readFileSync(input, 'utf8'));
      return `export default ${JSON.stringify(content)};`;
    },
  };
}
