import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRulebookYaml } from '@/lib/rulebookConfig';

const source = readFileSync('skills/squat/rules.yaml', 'utf8');

describe('parseRulebookYaml', () => {
  it('parses the canonical rules with reference pages in the documented range', () => {
    const rules = parseRulebookYaml(source);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((rule) => rule.refPages.every((page) => page >= 1 && page <= 35))).toBe(true);
    expect(rules.find((rule) => rule.id === 'depth')?.ourTolerance?.label).toContain('Engineering');
    expect(rules.find((rule) => rule.id === 'depth')?.sourceValue).toContain('Hip landmark');
  });

  it('rejects invalid citation pages and duplicate rule ids', () => {
    expect(() =>
      parseRulebookYaml(source.replace('ref_pages: [2, 15, 17, 33, 35]', 'ref_pages: [36]'))
    ).toThrow();
    expect(() =>
      parseRulebookYaml(source.replace('id: bar_over_midfoot', 'id: depth'))
    ).toThrow('Duplicate rule id');
  });
});
