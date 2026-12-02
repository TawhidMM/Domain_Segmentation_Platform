import { useCallback } from 'react';
import { ExperimentStatus } from '@/types';
import type { SkippedExperiment } from '@/utils/annotationStatus';
import { isExperimentReadyToSubmit } from '@/utils/annotationStatus';
import { useExperimentsStore } from '@/stores/experiments';
import { submitExperiment } from '@/services/experimentService';

interface JobRedirectInfo {
  experimentId: string;
  accessToken: string;
}

export interface SubmitExperimentsResult {
  redirectInfo: JobRedirectInfo | null;
  submittedCount: number;
  skipped: SkippedExperiment[];
}

export const useSubmitExperiments = () => useCallback(async (): Promise<SubmitExperimentsResult> => {
  const experiments = useExperimentsStore.getState().experiments;
  const unsubmitted = experiments.filter((experiment) => experiment.status === ExperimentStatus.NOT_SUBMITTED);
  const skipped: SkippedExperiment[] = [];
  const ready = unsubmitted.filter((experiment) => {
    if (isExperimentReadyToSubmit(experiment)) return true;

    skipped.push({
      id: experiment.id,
      experimentName: experiment.experimentName,
      reason: experiment.datasetIds.length === 0
        ? 'No datasets selected'
        : 'Missing required manual annotation for one or more datasets',
    });
    return false;
  });

  if (ready.length === 0) {
    return { redirectInfo: null, submittedCount: 0, skipped };
  }

  ready.forEach((experiment) => {
    useExperimentsStore.getState().updateExperimentStatus(experiment.id, ExperimentStatus.QUEUED);
  });

  let redirectInfo: JobRedirectInfo | null = null;
  let submittedCount = 0;

  for (const experiment of ready) {
    try {
      const response = await submitExperiment(experiment);
      useExperimentsStore.getState().fillRunIds(experiment.id, response.runs_by_dataset);
      useExperimentsStore.getState().updateExperiment(experiment.id, {
        experimentId: response.experiment_id,
        accessToken: response.access_token,
        result: null,
        metrics: null,
      });

      if (!redirectInfo) {
        redirectInfo = {
          experimentId: response.experiment_id,
          accessToken: response.access_token,
        };
      }

      submittedCount += 1;
    } catch (error) {
      console.error(`Failed to submit experiment ${experiment.id}:`, error);
      useExperimentsStore.getState().updateExperimentStatus(experiment.id, ExperimentStatus.NOT_SUBMITTED);
    }
  }

  return { redirectInfo, submittedCount, skipped };
}, []);
