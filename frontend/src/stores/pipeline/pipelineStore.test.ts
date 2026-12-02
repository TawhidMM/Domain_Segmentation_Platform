import { afterEach, describe, expect, it } from 'vitest';
import { ExperimentStatus } from '@/types';
import type { Experiment, ToolSchema } from '@/types';
import { useExperimentsStore } from '@/stores/experiments';
import { usePipelineStore } from './pipelineStore';

const schema: ToolSchema = {
  tool_id: 'pipeline-test',
  label: 'Pipeline Test',
  description: '',
  parameters: {
    threshold: { type: 'float', label: 'Threshold', default: 0.25, ui_group: 'basic' },
    iterations: { type: 'int', label: 'Iterations', default: 100, ui_group: 'basic' },
  },
};

const makeExperiment = (): Experiment => ({
  id: 'experiment-edit-test',
  toolId: schema.tool_id,
  experimentName: schema.label,
  toolSchema: schema,
  datasetIds: ['D1', 'D2'],
  datasetParams: {
    D1: { threshold: 0.5 },
    D2: { iterations: 150 },
  },
  seedList: [7],
  status: ExperimentStatus.NOT_SUBMITTED,
  createdAt: new Date(),
  completedAt: null,
  result: null,
});

afterEach(() => {
  usePipelineStore.getState().resetBuilderState();
  useExperimentsStore.getState().resetExperiments();
  localStorage.removeItem('pipeline-store-v2');
  localStorage.removeItem('experiments-store-v1');
});

describe('pipeline builder store', () => {
  it('keeps experiment membership separate from edit targets and preserves per-dataset values', () => {
    const store = usePipelineStore.getState();
    store.selectTool(schema);
    store.setDatasetIds(['D1', 'D2']);
    store.editParam('threshold', 0.4);
    store.setTargets(['D2'], 'D2');
    store.editParam('iterations', 175);

    const state = usePipelineStore.getState();
    expect(state.datasetIds).toEqual(['D1', 'D2']);
    expect(state.targetIds).toEqual(['D2']);
    expect(state.focusDatasetId).toBe('D2');
    expect(state.datasetParams).toEqual({
      D1: { threshold: 0.4 },
      D2: { threshold: 0.4, iterations: 175 },
    });

    state.setDatasetIds(['D1']);
    expect(usePipelineStore.getState().datasetParams).toEqual(state.datasetParams);
    state.setDatasetIds(['D1', 'D2']);
    state.setTargets(['D1', 'not-a-member'], 'not-a-member');
    const constrainedState = usePipelineStore.getState();
    expect(constrainedState.targetIds).toEqual(['D1']);
    expect(constrainedState.focusDatasetId).toBe('D1');
  });

  it('locks membership during edit and preserves dataset tweaks and run identities on parameter save', () => {
    const experiment = makeExperiment();
    useExperimentsStore.getState().addExperiment(experiment);
    const saved = useExperimentsStore.getState().experiments[0];
    expect(usePipelineStore.getState().loadExperimentForEditing(saved)).toBe(true);

    const builder = usePipelineStore.getState();
    builder.setTargets(['D1'], 'D1');
    builder.editParam('threshold', 0.9);
    builder.setDatasetIds(['D1']);

    const beforeSave = useExperimentsStore.getState().experiments[0];
    const runsBeforeSave = beforeSave.runs;
    const editedState = usePipelineStore.getState();
    useExperimentsStore.getState().updateExperiment(saved.id, {
      datasetParams: editedState.datasetParams,
      seedList: editedState.seedList,
    });

    const afterSave = useExperimentsStore.getState().experiments[0];
    expect(afterSave.datasetIds).toEqual(['D1', 'D2']);
    expect(afterSave.datasetParams).toEqual({
      D1: { threshold: 0.9 },
      D2: { iterations: 150 },
    });
    expect(afterSave.runs).toBe(runsBeforeSave);
    expect(usePipelineStore.getState().datasetIds).toEqual(['D1', 'D2']);
  });

  it('persists members, tweaks, targets, and focus together', () => {
    const store = usePipelineStore.getState();
    store.selectTool(schema);
    store.setDatasetIds(['D1', 'D2']);
    store.setTargets(['D2'], 'D2');
    store.editParam('iterations', 250);

    const persisted = JSON.parse(localStorage.getItem('pipeline-store-v2') ?? '{}').state;
    expect(persisted.datasetIds).toEqual(['D1', 'D2']);
    expect(persisted.datasetParams).toEqual({ D2: { iterations: 250 } });
    expect(persisted.targetIds).toEqual(['D2']);
    expect(persisted.focusDatasetId).toBe('D2');
  });
});
