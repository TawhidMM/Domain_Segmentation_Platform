import { describe, expect, it } from 'vitest';
import { ExperimentStatus } from '@/types';
import type { Experiment, ToolSchema } from '@/types';
import { getAnnotationRequiredDatasetIds, isExperimentReadyToSubmit } from './annotationStatus';

const schema: ToolSchema = {
  tool_id: 'annotation-test',
  label: 'Annotation Test',
  description: '',
  requirements: {
    manual_annotation: {
      is_required: true,
      depends_on: { schema: ['expert'] },
    },
  },
  parameters: {
    schema: {
      type: 'enum',
      label: 'Schema',
      default: 'expert',
      options: ['expert', 'mclust'],
      ui_group: 'basic',
    },
  },
};

const experiment: Experiment = {
  id: 'annotation-experiment',
  toolId: schema.tool_id,
  experimentName: schema.label,
  toolSchema: schema,
  datasetIds: ['D1', 'D2'],
  datasetParams: { D1: {}, D2: { schema: 'mclust' } },
  seedList: [1],
  status: ExperimentStatus.NOT_SUBMITTED,
  createdAt: new Date(),
  completedAt: null,
  result: null,
};

describe('dataset-specific annotation requirements', () => {
  it('requires annotation only for datasets whose effective values meet the condition', () => {
    expect(getAnnotationRequiredDatasetIds(experiment)).toEqual(['D1']);
    expect(isExperimentReadyToSubmit(experiment)).toBe(false);
    expect(isExperimentReadyToSubmit({
      ...experiment,
      annotationIds: { D1: 'annotation-id' },
    })).toBe(true);
  });
});
