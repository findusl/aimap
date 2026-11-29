import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const stateIds = [
  '001', '002', '003', '004', '005', '006', '007', '008', '009', '010',
  '011', '012', '013', '014', '015', '016', '017', '018', '019', '020',
  '021', '022', '023', '024', '025', '026', '027', '028', '029', '031',
  '032', '033', '034', '035', '036', '037', '041', '042', '043', '044',
] as const;
export type StateId = typeof stateIds[number];
export type CaseId = `${StateId}-${string}`;
export type SpecStep = { number: number; text: string; optional: boolean };
type Specification = { id: CaseId; title: string; steps: SpecStep[]; requiredNext?: CaseId };

export function requiredNextCase(body: string, id: CaseId, file: string): CaseId | undefined {
  const declarations = body.match(/^\*\*Required next case\*\*.*$/gm);
  if (!declarations) return undefined;
  const successor = /^\*\*Required next case\*\*: TC (\d{3}-\d{2})\s*$/.exec(declarations[0])?.[1];
  if (declarations.length !== 1 || !successor) {
    throw new Error(`Invalid required next case for TC ${id} in ${file}`);
  }
  return successor as CaseId;
}

const directory = resolve(__dirname, '../../../2_end-to-end-tests');
export const specifications = new Map<CaseId, Specification>();
const foundStates = new Set<string>();

for (const group of readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
  for (const file of readdirSync(join(directory, group.name))) {
    const state = /^state-(\d{3})-.+\.md$/.exec(file)?.[1];
    if (!state) continue;
    if (foundStates.has(state)) throw new Error(`Duplicate specification for State ${state}`);
    foundStates.add(state);
    const markdown = readFileSync(join(directory, group.name, file), 'utf8');
    const cases = [...markdown.matchAll(/^## TC (\d{3}-\d{2}) — (.+)$/gm)];
    for (const [index, heading] of cases.entries()) {
      const [, rawId, title] = heading;
      const id = rawId as CaseId;
      if (!id.startsWith(state + '-') || specifications.has(id)) {
        throw new Error(`Invalid or duplicate case ${id} in ${file}`);
      }
      const body = markdown.slice(heading.index! + heading[0].length, cases[index + 1]?.index);
      const steps = [...body.matchAll(/^(\d+)\. (.+)$/gm)].map(([, number, text]) => ({
        number: Number(number), text, optional: text.startsWith('**Optional**'),
      }));
      if (steps.length === 0 || steps.some((step, index) => step.number !== index + 1)) {
        throw new Error(`Invalid steps for TC ${id} in ${file}`);
      }
      const requiredNext = requiredNextCase(body, id, file);
      specifications.set(id, { id, title, steps, ...(requiredNext && { requiredNext }) });
    }
  }
}

if (foundStates.size !== stateIds.length || stateIds.some(id => !foundStates.has(id))) {
  throw new Error('The end-to-end state IDs differ from the Markdown specifications');
}

for (const { id, requiredNext } of specifications.values()) {
  if (requiredNext && !specifications.has(requiredNext)) {
    throw new Error(`TC ${id} requires unknown next case TC ${requiredNext}`);
  }
}
