import { describe, expect, it } from 'vitest';
import type { DatasetParams, ToolSchema } from '@/types';
import {
  applyEdit,
  getDefaults,
  getEffectiveParams,
  getSubmitParams,
  validateExperimentParams,
} from './experimentParams';

const schema: ToolSchema = {
  tool_id: 'test-tool',
  label: 'Test Tool',
  description: '',
  parameters: {
    profile: {
      type: 'enum',
      label: 'Profile',
      default: 'base',
      options: ['base', 'alternate'],
      ui_group: 'basic',
    },
    threshold: { type: 'float', label: 'Threshold', ui_group: 'basic' },
    iterations: { type: 'int', label: 'Iterations', min: 1, ui_group: 'basic' },
  },
  profiles: {
    base: { overrides: { threshold: 0.25, iterations: 100 } },
    alternate: { overrides: { threshold: 0.75, iterations: 200 } },
  },
};

describe('experiment parameter snapshots', () => {
  it('keeps edits isolated and submits only the changed dataset values', () => {
    const empty: DatasetParams = {};
    const experimentA = applyEdit(schema, empty, ['D1'], 'threshold', 0.4);
    const experimentB = applyEdit(schema, empty, ['D1'], 'iterations', 150);

    expect(getSubmitParams(schema, experimentA, 'D1')).toEqual({ threshold: 0.4 });
    expect(getSubmitParams(schema, experimentB, 'D1')).toEqual({ iterations: 150 });
  });

  it('resets only the target dataset when its profile changes', () => {
    const initial = {
      D1: { threshold: 0.4, iterations: 150 },
      D2: { iterations: 175 },
    };

    const next = applyEdit(schema, initial, ['D1'], 'profile', 'alternate');

    expect(next).toEqual({ D1: { profile: 'alternate' }, D2: initial.D2 });
    expect(getEffectiveParams(schema, next, 'D1')).toEqual({
      profile: 'alternate',
      threshold: 0.75,
      iterations: 200,
    });
    expect(getEffectiveParams(schema, next, 'D2')).toEqual({
      profile: 'base',
      threshold: 0.25,
      iterations: 175,
    });
  });

  it('uses the schema defaults for untouched datasets and removes default-equal edits', () => {
    const defaults = getDefaults(schema);
    const initial = applyEdit(schema, {}, ['D1'], 'threshold', 0.4);
    const reset = applyEdit(schema, initial, ['D1'], 'threshold', defaults.threshold);

    expect(getSubmitParams(schema, {}, 'D1')).toEqual({});
    expect(reset).toEqual({ D1: {} });
  });

  it('resolves the focused dataset from its own tweaks', () => {
    const datasetParams = {
      D1: { threshold: 0.4 },
      D2: { threshold: 0.7 },
    };

    expect(getEffectiveParams(schema, datasetParams, 'D2').threshold).toBe(0.7);
  });

  it('validates every dataset using its effective values and reports its name', () => {
    const result = validateExperimentParams(
      schema,
      ['D1', 'D2'],
      { D2: { iterations: 0 } },
      (datasetId) => `Dataset ${datasetId}`,
    );

    expect(result).toEqual({
      valid: false,
      errors: ['Dataset D2: Parameter "Iterations" must be at least 1'],
    });
  });
});
