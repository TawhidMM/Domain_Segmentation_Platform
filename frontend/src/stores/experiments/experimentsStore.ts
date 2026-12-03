import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { v4 as UUID } from 'uuid';
import { ExperimentStatus } from '@/types';
import type { DatasetParams, Experiment, Run, DatasetRunMapping, ToolSchema } from '@/types';
import { validateExperimentsWithBackend } from './experimentsActions';
import { areParamValuesEqual, getDefaults } from '@/utils/experimentParams';

export interface ExperimentsState {
  experiments: Experiment[];
  activeExperimentId: string | null;
}

export interface ExperimentsActions {
  addExperiment: (experiment: Experiment) => void;
  removeExperiment: (id: string) => void;
  setActiveExperiment: (id: string | null) => void;
  updateExperimentRuns: (experimentId: string, runs: Run[]) => void;
  updateExperimentStatus: (experimentId: string, status: ExperimentStatus) => void;
  updateExperimentReadiness: (
    experimentId: string,
    readiness: Pick<Experiment,
      'totalRuns' | 'completedRuns' | 'failedRuns' | 'usedRuns' | 'comparable' | 'comparableReason'
    >
  ) => void;
  fillRunIds: (experimentId: string, runsByDataset: DatasetRunMapping[]) => void;
  updateExperiment: (
    experimentId: string,
    updates: Partial<Pick<Experiment,
      'datasetParams' | 'seedList' | 'experimentId' | 'accessToken' | 'result' | 'metrics'
    >>
  ) => void;
  setExperimentAnnotation: (experimentId: string, datasetId: string, annotationId: string | null) => void;
  resetExperiments: () => void;
  validateExperimentsWithBackend: (validDatasetIds?: Set<string>) => Promise<{ removedSubmitted: number; removedUnsubmitted: number }>;
}

export type ExperimentsStore = ExperimentsState & ExperimentsActions;

function computeExperimentName(toolName: string, allExperiments: Experiment[]): string {
  const numberedPrefix = `${toolName} #`;

  let maxSuffix = 0;

  for (const experiment of allExperiments) {
    if (experiment.experimentName === toolName) {
      maxSuffix = Math.max(maxSuffix, 1);
    }
    else if (experiment.experimentName.startsWith(numberedPrefix)) {
      const suffix = experiment.experimentName.slice(numberedPrefix.length);

      if (/^\d+$/.test(suffix)) {
        maxSuffix = Math.max(maxSuffix, Number(suffix));
      }
    }
  }

  if (maxSuffix === 0) return toolName;

  return `${toolName} #${maxSuffix + 1}`;
}

function buildInitialRuns(experiment: Experiment): Run[] {
  return experiment.datasetIds.flatMap((datasetId) =>
    experiment.seedList.map((seed) => {
      return {
        id: UUID(),
        runId: '',
        datasetId,
        seed,
        status: ExperimentStatus.NOT_SUBMITTED,
        error_message: null,
        result: null,
      };
    })
  );
}

type PersistedExperimentStoreState = Pick<ExperimentsState, 'experiments' | 'activeExperimentId'>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isToolSchema = (value: unknown): value is ToolSchema =>
  isRecord(value) &&
  typeof value.tool_id === 'string' &&
  typeof value.label === 'string' &&
  typeof value.description === 'string' &&
  isRecord(value.parameters);

const asDatasetParams = (value: unknown): DatasetParams =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))
      )
    : {};

export function migratePersistedExperiments(value: unknown): PersistedExperimentStoreState {
  const persisted = isRecord(value) ? value : {};
  const experiments = Array.isArray(persisted.experiments)
    ? persisted.experiments.flatMap((entry): Experiment[] => {
        if (!isRecord(entry) || !Array.isArray(entry.datasetIds)) return [];
        const datasetIds = entry.datasetIds.filter((id): id is string => typeof id === 'string');
        const schema = isToolSchema(entry.toolSchema) ? entry.toolSchema : undefined;
        if (entry.status === ExperimentStatus.NOT_SUBMITTED && !schema) return [];

        const legacyParameters = isRecord(entry.parameters) ? entry.parameters : {};
        const legacyDatasetParams = asDatasetParams(entry.datasetParams);
        const datasetParams: DatasetParams = Object.fromEntries(
          datasetIds.map((datasetId) => {
            const values = {
              ...legacyParameters,
              ...(legacyDatasetParams[datasetId] ?? {}),
            };
            if (!schema) return [datasetId, values];

            const baseDefaults = getDefaults(schema);
            const profile = typeof values.profile === 'string' ? values.profile : undefined;
            const profileDefaults = getDefaults(schema, profile);
            const tweaks = { ...values };
            Object.entries(tweaks).forEach(([key, value]) => {
              const defaults = key === 'profile' ? baseDefaults : profileDefaults;
              if (areParamValuesEqual(value, defaults[key])) delete tweaks[key];
            });
            return [datasetId, tweaks];
          })
        );
        const migrated = Object.fromEntries(
          Object.entries(entry).filter(([key]) =>
            key !== 'parameters' && key !== 'requirements' && key !== 'numberOfRuns'
          )
        );

        return [{
          ...migrated,
          datasetIds,
          datasetParams,
        } as Experiment];
      })
    : [];

  return {
    experiments,
    activeExperimentId: typeof persisted.activeExperimentId === 'string' &&
      experiments.some((experiment) => experiment.id === persisted.activeExperimentId)
      ? persisted.activeExperimentId
      : experiments[0]?.id ?? null,
  };
}

const STORAGE_KEY = 'experiments-store-v1';

const initialState: ExperimentsState = {
  experiments: [],
  activeExperimentId: null,
};

export const useExperimentsStore = create<ExperimentsStore>()(
  persist(
    (set, get) => {
      const actions = {
        addExperiment: (experiment: Experiment) => {
          set((prev) => {
            const experimentName = computeExperimentName(experiment.toolId, prev.experiments);
            const initialRuns = buildInitialRuns(experiment);
            const experimentWithDisplayName = { ...experiment, experimentName, runs: initialRuns };
            return { experiments: [...prev.experiments, experimentWithDisplayName], activeExperimentId: experiment.id };
          });
        },
        removeExperiment: (id: string) => {
          set((prev) => {
            const nextExperiments = prev.experiments.filter((e) => e.id !== id);
            let nextActiveId = prev.activeExperimentId;
            if (prev.activeExperimentId === id) nextActiveId = nextExperiments[0]?.id ?? null;
            return { experiments: nextExperiments, activeExperimentId: nextActiveId };
          });
        },
        setActiveExperiment: (id: string | null) => set({ activeExperimentId: id }),
        updateExperimentRuns: (experimentId: string, runs: Run[]) => {
          set((prev) => ({
            experiments: prev.experiments.map((e) => e.id === experimentId ? { ...e, runs } : e),
          }));
        },
        updateExperimentStatus: (experimentId: string, status: ExperimentStatus) => {
          set((prev) => ({
            experiments: prev.experiments.map((e) => e.id === experimentId ? { ...e, status } : e),
          }));
        },
        updateExperimentReadiness: (experimentId, readiness) => {
          set((prev) => ({
            experiments: prev.experiments.map((e) =>
              e.id === experimentId ? { ...e, ...readiness } : e
            ),
          }));
        },
        fillRunIds: (experimentId: string, runsByDataset: DatasetRunMapping[]) => {
          set((prev) => {
            const experiment = prev.experiments.find((e) => e.id === experimentId);
            if (!experiment || !experiment.runs) return { experiments: prev.experiments };
            const datasetToRunIds = new Map<string, string[]>();
            for (const mapping of runsByDataset) datasetToRunIds.set(mapping.dataset_id, mapping.run_ids);
            const updatedRuns: Run[] = experiment.runs.map((run) => {
              const runIds = datasetToRunIds.get(run.datasetId);
              if (!runIds) return run;
              const seedIndex = experiment.seedList.indexOf(run.seed);
              const runId = runIds[seedIndex] ?? '';
              return { ...run, runId, status: ExperimentStatus.QUEUED };
            });
            return { experiments: prev.experiments.map((e) => e.id === experimentId ? { ...e, runs: updatedRuns } : e) };
          });
        },
        updateExperiment: (
          experimentId: string,
          updates: Partial<Pick<Experiment,
            'datasetParams' | 'seedList' | 'experimentId' | 'accessToken' | 'result' | 'metrics'
          >>
        ) => {
          set((prev) => ({
            experiments: prev.experiments.map((e) => {
              if (e.id !== experimentId) return e;
              const next: Experiment = { ...e, ...updates };
              const seedListChanged = updates.seedList !== undefined &&
                (updates.seedList.length !== e.seedList.length ||
                  updates.seedList.some((seed, index) => seed !== e.seedList[index]));
              if (seedListChanged) {
                next.runs = e.datasetIds.flatMap((datasetId) =>
                  (updates.seedList ?? e.seedList).map((seed) => ({
                    id: UUID(),
                    runId: '',
                    datasetId,
                    seed,
                    status: ExperimentStatus.NOT_SUBMITTED,
                    error_message: null,
                    result: null,
                  }))
                );
              }
              return next;
            }),
            activeExperimentId: experimentId,
          }));
        },
        setExperimentAnnotation: (experimentId: string, datasetId: string, annotationId: string | null) => {
          set((prev) => ({
            experiments: prev.experiments.map((e) => {
              if (e.id !== experimentId) return e;
              const nextAnnotationIds = { ...(e.annotationIds ?? {}) };
              if (annotationId === null) {
                delete nextAnnotationIds[datasetId];
              } else {
                nextAnnotationIds[datasetId] = annotationId;
              }
              return { ...e, annotationIds: nextAnnotationIds };
            }),
          }));
        },

        resetExperiments: () => set({ experiments: [], activeExperimentId: null }),
        validateExperimentsWithBackend: (validDatasetIds?: Set<string>) => validateExperimentsWithBackend(get, set, validDatasetIds),
      };

      return {
        ...initialState,
        ...actions,
      };
    },
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      version: 1,
      migrate: (persistedState) => migratePersistedExperiments(persistedState),
      partialize: (state) => ({
        experiments: state.experiments,
        activeExperimentId: state.activeExperimentId,
      }),
    }
  )
);
