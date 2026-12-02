import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { createPipelineActions } from './pipelineActions';
import type { PipelineStore, PipelineState } from './pipelineTypes';

const STORAGE_KEY = 'pipeline-store-v2';

const initialState: PipelineState = {
  activeStep: 0,
  editingExperimentId: null,
  toolSchema: null,
  seedList: [],
  datasetIds: [],
  datasetParams: {},
  targetIds: [],
  focusDatasetId: null,
};

export const usePipelineStore = create<PipelineStore>()(
  persist(
    (set, get) => ({
      ...initialState,
      ...createPipelineActions(set, get),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        activeStep: state.activeStep,
        editingExperimentId: state.editingExperimentId,
        toolSchema: state.toolSchema,
        seedList: state.seedList,
        datasetIds: state.datasetIds,
        datasetParams: state.datasetParams,
        targetIds: state.targetIds,
        focusDatasetId: state.focusDatasetId,
      }),
    }
  )
);
