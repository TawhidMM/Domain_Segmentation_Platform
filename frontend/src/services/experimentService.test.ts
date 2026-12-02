import { describe, expect, it } from 'vitest';
import { ExperimentStatus } from '@/types';
import type { Experiment, ToolSchema } from '@/types';
import { buildExperimentSubmitPayload } from './experimentService';

const schema: ToolSchema = {
  tool_id: 'submit-test',
  label: 'Submit Test',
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
    iterations: { type: 'int', label: 'Iterations', ui_group: 'basic' },
  },
  profiles: {
    base: { overrides: { threshold: 0.25, iterations: 100 } },
    alternate: { overrides: { threshold: 0.75, iterations: 200 } },
  },
};

const makeExperiment = (
  id: string,
  datasetParams: Experiment['datasetParams'],
): Experiment => ({
  id,
  toolId: schema.tool_id,
  experimentName: id,
  toolSchema: schema,
  datasetIds: ['D1', 'D2'],
  datasetParams,
  seedList: [7],
  status: ExperimentStatus.NOT_SUBMITTED,
  createdAt: new Date(),
  completedAt: null,
  result: null,
});

describe('buildExperimentSubmitPayload', () => {
  it('submits only changed values from each experiment dataset snapshot', () => {
    const experimentA = makeExperiment('A', { D1: { threshold: 0.4 }, D2: {} });
    const experimentB = makeExperiment('B', { D1: { iterations: 150 }, D2: {} });
    const experimentC = makeExperiment('C', { D1: { profile: 'alternate' }, D2: {} });

    expect(buildExperimentSubmitPayload(experimentA).dataset_configs.map(({ params }) => params)).toEqual([
      { threshold: 0.4 },
      {},
    ]);
    expect(buildExperimentSubmitPayload(experimentB).dataset_configs.map(({ params }) => params)).toEqual([
      { iterations: 150 },
      {},
    ]);
    expect(buildExperimentSubmitPayload(experimentC).dataset_configs.map(({ params }) => params)).toEqual([
      { profile: 'alternate' },
      {},
    ]);
  });

  it('uses the stored per-dataset values when a legacy submitted experiment has no schema', () => {
    const experiment = makeExperiment('legacy', { D1: { threshold: 0.4 }, D2: {} });
    experiment.toolSchema = undefined;

    expect(buildExperimentSubmitPayload(experiment).dataset_configs[0].params).toEqual({ threshold: 0.4 });
    expect(buildExperimentSubmitPayload(experiment).dataset_configs[1].params).toEqual({});
  });
});
