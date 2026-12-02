import type { ExperimentsStore } from './experimentsStore';
import { checkExperimentsExistence } from '@/services/experimentService';
import { ExperimentStatus } from '@/types';


export const validateExperimentsWithBackend = async (
  get: () => ExperimentsStore,
  set: (partial: Partial<ExperimentsStore> | ((prev: ExperimentsStore) => Partial<ExperimentsStore>)) => void,
  validDatasetIds: Set<string> = new Set(),
): Promise<{ removedSubmitted: number; removedUnsubmitted: number }> => {

  const state = get();
  const submittedExperiments = state.experiments.filter(
    (e) => e.experimentId && e.accessToken
  );

  try {
    // Remove submitted experiments that are no longer valid on the backend.
    // Submitted experiments still valid on the server are always kept — even if
    // their datasets were removed locally or expired.
    let removedSubmitted = 0;
    let survivingExperiments = state.experiments;

    if (submittedExperiments.length > 0) {
      const backendPairs = submittedExperiments.map((e) => ({
        experiment_id: e.experimentId!,
        token: e.accessToken!,
      }));
      const validIds = await checkExperimentsExistence(backendPairs);
      const validIdSet = new Set(validIds);

      removedSubmitted = submittedExperiments.filter(
        (e) => !validIdSet.has(e.experimentId!)
      ).length;
      survivingExperiments = state.experiments.filter(
        (e) => !e.experimentId || validIdSet.has(e.experimentId!)
      );
    }

    // Remove unsubmitted experiments whose datasetIds reference expired datasets.
    // validDatasetIds comes from the actual surviving datasets in the dataset store,
    // so this check is no longer self-referential.
    const prunedUnsubmitted = survivingExperiments.filter(
      (e) => e.status === ExperimentStatus.NOT_SUBMITTED && e.datasetIds.some((id) => !validDatasetIds.has(id))
    );
    const finalExperiments = survivingExperiments.filter(
      (e) => !(e.status === ExperimentStatus.NOT_SUBMITTED && e.datasetIds.some((id) => !validDatasetIds.has(id)))
    );

    const nextActiveId = state.activeExperimentId && finalExperiments.some((e) => e.id === state.activeExperimentId)
      ? state.activeExperimentId
      : finalExperiments[0]?.id ?? null;

    set((prev) => ({
      experiments: finalExperiments,
      activeExperimentId: nextActiveId,
    }));

    return {
      removedSubmitted,
      removedUnsubmitted: prunedUnsubmitted.length,
    };
  } catch (error) {
    console.error('Failed to validate experiments with backend:', error);
    return { removedSubmitted: 0, removedUnsubmitted: 0 };
  }
};