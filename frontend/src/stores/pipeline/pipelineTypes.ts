import type { DatasetParams, Experiment, ToolSchema } from '@/types';

export interface PipelineState {
  activeStep: number;
  editingExperimentId: string | null;
  toolSchema: ToolSchema | null;
  seedList: number[];
  datasetIds: string[];
  datasetParams: DatasetParams;
  targetIds: string[];
  focusDatasetId: string | null;
}

export interface PipelineActions {
  selectTool: (schema: ToolSchema | null) => void;
  setSeedList: (seedList: number[]) => void;
  setActiveStep: (step: number) => void;
  setDatasetIds: (datasetIds: string[]) => void;
  setTargets: (targetIds: string[], focusDatasetId: string | null) => void;
  editParam: (key: string, value: unknown) => void;
  resetBuilderState: () => void;
  loadExperimentForEditing: (experiment: Experiment) => boolean;
  handleStepBack: () => void;
}

export type PipelineStore = PipelineState & PipelineActions;
