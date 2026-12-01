import { execFileSync } from 'node:child_process';
import { globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import ts from 'typescript';
import { verificationShards } from './verification-plan.mjs';

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
const entries = Object.values(verificationShards).flatMap(({ commands }) => commands);
// The slow installer and README journeys run in installer-journeys.yml.
entries.push('test:installer:slow', 'test:readme');

const vitestConfigs = new Set();
const nodeTestFiles = new Set();
const journeys = new Set();
for (const entry of entries) {
  if (entry.node) {
    journeys.add(entry.node.join(' '));
    continue;
  }
  // Collect all Vitest partitions and dedicated files together once.
  const name = Array.isArray(entry) ? entry[0] : entry;
  if (!name.startsWith('test:')) continue;
  const commands = scripts[name].split(' && ').map(command => command.split(/\s+/));
  for (const [program, ...args] of commands) {
    if (program === 'vitest') {
      const configIndex = args.indexOf('--config');
      if (configIndex === -1 || !args[configIndex + 1]) throw Error(`Missing Vitest config in ${name}`);
      vitestConfigs.add(args[configIndex + 1]);
    } else if (program === 'node' && args.includes('--test')) {
      const patterns = args.filter(arg => arg.endsWith('.test.mjs'));
      if (!patterns.length) throw Error(`Missing Node test files in ${name}`);
      for (const pattern of patterns) {
        const matches = globSync(pattern);
        if (!matches.length) throw Error(`No Node test files match ${pattern}`);
        for (const file of matches) nodeTestFiles.add(file);
      }
    } else if (program === 'node') {
      journeys.add(args.join(' '));
    } else if (program !== 'pnpm' || args[0] !== 'exec' || args[1] !== 'rer' || args[2] !== 'build') {
      throw Error(`Unrecognized test command in ${name}: ${program} ${args.join(' ')}`);
    }
  }
}

function collectVitest() {
  const scratch = mkdtempSync(join(tmpdir(), 'vector-test-budget-'));
  try {
    const output = join(scratch, 'collection.json');
    return [...vitestConfigs].reduce((count, config) => {
      execFileSync('pnpm', ['exec', 'vitest', 'list', '--config', config, '--maxWorkers=3', `--json=${output}`], {
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      return count + JSON.parse(readFileSync(output, 'utf8')).length;
    }, 0);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function countFromShards(directory) {
  const reports = new Map();
  // Evidence artifacts can retain the hidden verification directory.
  const files = readdirSync(directory, { recursive: true });
  for (const file of files.filter(path => /^shard-.+\.json$/.test(basename(path)))) {
    const report = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    if (reports.has(report.shard)) throw Error(`Duplicate verification report for ${report.shard}`);
    reports.set(report.shard, report);
  }
  let count = 0;
  for (const [name, { commands }] of Object.entries(verificationShards)) {
    const report = reports.get(name);
    if (!report?.passed) throw Error(`Missing successful verification report for ${name}`);
    const vitestCommands = commands.filter(entry =>
      ['test:worker', 'test:markdown'].includes(Array.isArray(entry) ? entry[0] : entry));
    for (const entry of vitestCommands) {
      const command = Array.isArray(entry) ? entry.join(' ') : entry;
      const check = report.checks.find(check => check.command === command);
      if (!check?.passed || !Number.isSafeInteger(check.tests) || check.tests < 0) {
        throw Error(`Missing Vitest count for ${name}: ${command}`);
      }
      count += check.tests;
    }
  }
  return count;
}

const reportsArg = process.argv.indexOf('--reports');
const vitest = reportsArg === -1 ? collectVitest() : countFromShards(process.argv[reportsArg + 1]);

// Node's runner has no collection mode. These files register top-level test()
// calls synchronously. Count the declarations without starting native journeys.
let node = 0;
for (const path of nodeTestFiles) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
  const tests = source.statements.filter(statement =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    ts.isIdentifier(statement.expression.expression) && statement.expression.expression.text === 'test');
  if (!tests.length) throw Error(`No top-level test() declarations in ${path}`);
  node += tests.length;
}

const count = vitest + node + journeys.size;
console.log(`Vector tests: ${count} (${vitest} Vitest cases, ${node} Node cases, ${journeys.size} standalone CI journeys)`);
if (process.argv.includes('--check')) {
  const budget = JSON.parse(readFileSync('test-budget.json', 'utf8'));
  if (!Number.isSafeInteger(budget.cap) || count > budget.cap || count !== budget.count) {
    console.error(`Test budget requires ${budget.count} recorded tests with a cap of ${budget.cap}.`);
    process.exitCode = 1;
  }
}
