import { ExperimentStatus, WorkspaceView } from '@/types';
import type { Experiment, ToolSchema } from '@/types';
import { applyEdit } from '@/utils/experimentParams';
import { useUIStore } from '@/stores/ui/uiStore';
import type { PipelineState, PipelineStore } from './pipelineTypes';

const uniqueIds = (ids: string[]): string[] => [...new Set(ids)];

export const createPipelineActions = (
  set: (partial: Partial<PipelineState> | ((prev: PipelineState) => Partial<PipelineState>)) => void,
  get: () => PipelineStore,
) => ({
  selectTool: (schema: ToolSchema | null) => {
    const previous = get();
    if (previous.editingExperimentId || previous.toolSchema?.tool_id === schema?.tool_id) return;
    set({
      toolSchema: schema,
      datasetIds: [],
      datasetParams: {},
      targetIds: [],
      focusDatasetId: null,
    });
  },
  setSeedList: (seedList: number[]) => set({ seedList }),
  setActiveStep: (activeStep: number) => set({ activeStep }),
  setDatasetIds: (datasetIds: string[]) => {
    const previous = get();
    if (previous.editingExperimentId) return;
    const members = uniqueIds(datasetIds);
    const targetIds = members;
    const focusDatasetId = targetIds.includes(previous.focusDatasetId ?? '')
      ? previous.focusDatasetId
      : targetIds[0] ?? null;
    set({ datasetIds: members, targetIds, focusDatasetId });
  },
  setTargets: (targetIds: string[], requestedFocusId: string | null) => {
    set((prev) => {
      const members = new Set(prev.datasetIds);
      const targets = uniqueIds(targetIds).filter((id) => members.has(id));
      const focusDatasetId = requestedFocusId && targets.includes(requestedFocusId)
        ? requestedFocusId
        : targets[0] ?? null;
      return { targetIds: targets, focusDatasetId };
    });
  },
  editParam: (key: string, value: unknown) => {
    const previous = get();
    if (!previous.toolSchema || previous.targetIds.length === 0) return;
    set({
      datasetParams: applyEdit(
        previous.toolSchema,
        previous.datasetParams,
        previous.targetIds,
        key,
        value,
      ),
    });
  },
  resetBuilderState: () => set({
    activeStep: 0,
    editingExperimentId: null,
    toolSchema: null,
    seedList: [],
    datasetIds: [],
    datasetParams: {},
    targetIds: [],
    focusDatasetId: null,
  }),
  loadExperimentForEditing: (experiment: Experiment): boolean => {
    if (
      experiment.status !== ExperimentStatus.NOT_SUBMITTED ||
      !experiment.toolSchema ||
      experiment.datasetIds.length === 0
    ) {
      return false;
    }

    const datasetIds = [...experiment.datasetIds];
    set({
      toolSchema: experiment.toolSchema,
      seedList: [...experiment.seedList],
      datasetIds,
      datasetParams: Object.fromEntries(
        datasetIds.map((datasetId) => [
          datasetId,
          { ...(experiment.datasetParams[datasetId] ?? {}) },
        ])
      ),
      targetIds: [...datasetIds],
      focusDatasetId: datasetIds[0] ?? null,
      editingExperimentId: experiment.id,
      activeStep: 1,
    });
    useUIStore.getState().setWorkspaceView(WorkspaceView.BUILDER);
    return true;
  },
  handleStepBack: () => {
    const currentStep = get().activeStep;
    if (currentStep > 0) set({ activeStep: currentStep - 1 });
    else useUIStore.getState().setWorkspaceView(WorkspaceView.UPLOAD);
  },
});
