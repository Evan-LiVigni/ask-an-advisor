/** The policy lookup tool: searches the catalog-checked rules in src/shared/policy/nu-curriculum.ts. */
import { lookupNuPolicy } from '@/shared/policy/nu-curriculum';
import { toolFailure as fail, type AdvisorTool } from '@/shared/tools/types';

export const policyTools: AdvisorTool[] = [
  {
    label: 'Looking up Northeastern policy',
    personal: false,
    definition: {
      name: 'lookup_nu_policy',
      description:
        'Searches the catalog-checked Northeastern policy base: credit loads, overloads, co-op course limits, NUpath counting, transfer credit, probation, prerequisites, BSBA concentrations, DARS audit codes. Returns rules with citations. Use it instead of answering policy questions from memory.',
      input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    run(input) {
      if (typeof input.query !== 'string' || !input.query.trim()) return fail('query is required.');
      const found = lookupNuPolicy(input.query, 3);
      const result = {
        query: found.query,
        matches: found.matches.map((m) => ({ id: m.id, title: m.title, summary: m.summary, rules: m.rules, citation: m.citation, basis: m.basis, ...(m.caveat ? { caveat: m.caveat } : {}) })),
        other_topics: found.otherTopics,
      };
      return { ok: true, result, summary: found.matches.length ? found.matches.map((m) => m.title).join('; ').slice(0, 80) : 'No matching policy', escalations: [] };
    },
  },
];
