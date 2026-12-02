import type { Experiment } from '@/types';
import { checkDependsOn } from './dependsOn';
import { getEffectiveParams } from './experimentParams';

export function getAnnotationRequiredDatasetIds(exp: Experiment): string[] {
  const req = exp.toolSchema?.requirements?.manual_annotation;
  if (!req?.is_required) return [];

  return exp.datasetIds.filter((datasetId) =>
    checkDependsOn(
      req.depends_on,
      getEffectiveParams(exp.toolSchema, exp.datasetParams, datasetId),
    )
  );
}

export function isExperimentReadyToSubmit(exp: Experiment): boolean {
  if (exp.datasetIds.length === 0) return false;
  const requiredDatasetIds = getAnnotationRequiredDatasetIds(exp);
  return requiredDatasetIds.every((datasetId) => Boolean(exp.annotationIds?.[datasetId]));
}

export interface SkippedExperiment {
  id: string;
  experimentName: string;
  reason: string;
}

export interface SubmitSkipResult {
  redirectInfo: { experimentId: string; accessToken: string } | null;
  submittedCount: number;
  skipped: SkippedExperiment[];
}
