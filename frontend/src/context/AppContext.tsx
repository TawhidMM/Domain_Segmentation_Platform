import React, { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { WorkspaceView, WorkspaceTab } from '@/types';
import { usePipelineStore } from '@/stores/pipeline';
import { useExperimentsStore } from '@/stores/experiments';
import { useUIStore } from '@/stores/ui/uiStore.ts';
import {useImportResultsStore} from "@/stores/import-results";

const TOOL_WORKFLOW_STORAGE_KEY = 'select-tool-workflow-state-v1';
const BUILDER_STATE_STORAGE_KEY = 'experiment-builder-state-v1';

interface AppContextType {
  experiments: import('@/types').Experiment[];
  activeExperimentId: string | null;

  // Experiment actions - passthrough to pipeline store
  setActiveExperiment: (id: string | null) => void;
  removeExperiment: (id: string) => void;

  toggleComparisonExperiment: (id: string) => void;
  clearComparisonExperiments: () => void;

  // Workspace actions
  startNewExperiment: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // Experiments now come directly from pipeline store (persistent source of truth)
  const experiments = useExperimentsStore((state) => state.experiments);
  const activeExperimentId = useExperimentsStore((state) => state.activeExperimentId);
  const removeExperimentFromStore = useExperimentsStore((state) => state.removeExperiment);
  const setActiveExperimentInStore = useExperimentsStore((state) => state.setActiveExperiment);

  const [, setComparisonExperimentIds] = useState<string[]>([]);

  const toggleComparisonExperiment = useCallback((id: string) => {
    setComparisonExperimentIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((expId) => expId !== id);
      }
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  }, []);

  const clearComparisonExperiments = useCallback(() => {
    setComparisonExperimentIds([]);
  }, []);

  const startNewExperiment = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(BUILDER_STATE_STORAGE_KEY);
      window.sessionStorage.removeItem(TOOL_WORKFLOW_STORAGE_KEY);
    }

    // Use resetBuilderState to preserve already-created experiments, only reset builder state
    usePipelineStore.getState().resetBuilderState();
    useImportResultsStore.getState().resetImportResults();
    useUIStore.getState().setWorkspaceView(WorkspaceView.BUILDER);
    useUIStore.getState().setWorkspaceTab(WorkspaceTab.PIPELINE);
  }, []);

  // Experiment action passthroughs to pipeline store
  const setActiveExperiment = useCallback((id: string | null) => {
    setActiveExperimentInStore(id);
  }, [setActiveExperimentInStore]);

  const removeExperiment = useCallback((id: string) => {
    removeExperimentFromStore(id);
    setComparisonExperimentIds((prev) => prev.filter((expId) => expId !== id));
  }, [removeExperimentFromStore]);

  return (
    <AppContext.Provider
      value={{
        experiments,
        activeExperimentId,
        setActiveExperiment,
        removeExperiment,
        toggleComparisonExperiment,
        clearComparisonExperiments,
        startNewExperiment,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = (): AppContextType => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};