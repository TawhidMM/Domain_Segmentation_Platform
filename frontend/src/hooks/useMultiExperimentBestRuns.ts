import { useEffect, useState, useCallback, useRef } from 'react';
import {
  AllExperimentRunMetrics,
  ExperimentMetrics,
  ExperimentResult,
} from '@/types';
import { fetchAllExperimentRunMetrics, fetchBestRunResult } from '@/services/experimentService';

export interface ExperimentBestRunData {
  experimentId: string;
  result: ExperimentResult | null;
  metrics: ExperimentMetrics | null;
  bestRunId: string | null;
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  usedRuns: number;
  isLoading: boolean;
  error: string | null;
  errorCode?: number;
}

export interface ExperimentMetricsData {
  experimentId: string;
  metricsData: AllExperimentRunMetrics | null;
  isLoading: boolean;
  error: string | null;
  errorCode?: number;
}

export function useMultiExperimentBestRuns(
  experimentIds: string[],
  tokens: string[],
  datasetId: string | null,
  onUnavailable?: (experimentId: string) => void,
) {
  const [bestRunState, setBestRunState] = useState<{ [expId: string]: ExperimentBestRunData }>({});
  const [metricsState, setMetricsState] = useState<{ [expId: string]: ExperimentMetricsData }>({});
  const isMountedRef = useRef(true);

  // Initialize state for all experiments
  useEffect(() => {
    const initialBestRunState: { [expId: string]: ExperimentBestRunData } = {};
    const initialMetricsState: { [expId: string]: ExperimentMetricsData } = {};

    experimentIds.forEach((expId) => {
      initialBestRunState[expId] = {
        experimentId: expId,
        result: null,
        metrics: null,
        bestRunId: null,
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        usedRuns: 0,
        isLoading: true,
        error: null,
      };
      initialMetricsState[expId] = {
        experimentId: expId,
        metricsData: null,
        isLoading: true,
        error: null,
      };
    });

    setBestRunState(initialBestRunState);
    setMetricsState(initialMetricsState);
  }, [experimentIds.join(',')]);

  // Fetch best run result and all run metrics for a single experiment
  const fetchExperimentData = useCallback(
    async (experimentId: string, token: string) => {
      if (!token) {
        setBestRunState((prev) => ({
          ...prev,
          [experimentId]: {
            experimentId,
            result: null,
            metrics: null,
            bestRunId: null,
            totalRuns: 0,
            completedRuns: 0,
            failedRuns: 0,
            usedRuns: 0,
            isLoading: false,
            error: 'Invalid access token',
            errorCode: 400,
          },
        }));
        setMetricsState((prev) => ({
          ...prev,
          [experimentId]: {
            experimentId,
            metricsData: null,
            isLoading: false,
            error: 'Invalid access token',
            errorCode: 400,
          },
        }));
        return;
      }

      if (!datasetId) {
        return;
      }

      // Fetch best-run and all-run-metrics independently so a failure in
      // one does not discard the other's data (e.g. one failed run breaks
      // the whole request).
      const [bestRunResult, allRunsMetricsResult] = await Promise.allSettled([
        fetchBestRunResult(experimentId, datasetId, token),
        fetchAllExperimentRunMetrics(experimentId, token),
      ]);

      if (!isMountedRef.current) return;

      const normalizeError = (
        err: unknown
      ): { message: string; code: number | undefined } => {
        const e = err as { response?: { status?: number } } | undefined;
        const code = e?.response?.status;
        const message =
          code === 403
            ? 'Unauthorized access'
            : code === 404
              ? 'Experiment not found'
              : 'Failed to fetch experiment data';
        return { message, code };
      };
      const reportUnavailable = (err: unknown) => {
        const status = (err as { response?: { status?: number } } | undefined)
          ?.response?.status;
        const unavailable = status === 404 || status === 409;
        if (unavailable) {
          onUnavailable?.(experimentId);
        }
        return unavailable;
      };

      // ---- Best run result (independent) ----
      if (bestRunResult.status === 'fulfilled') {
        const bestRunResponse = bestRunResult.value;
        setBestRunState((prev) => ({
          ...prev,
          [experimentId]: {
            ...prev[experimentId],
            experimentId,
            result: bestRunResponse?.result || null,
            metrics: bestRunResponse?.metrics || null,
            bestRunId: bestRunResponse?.run_id || null,
            isLoading: false,
            error: null,
          },
        }));
      } else {
        const { message, code } = normalizeError(bestRunResult.reason);
        const unavailable = reportUnavailable(bestRunResult.reason);
        console.error(
          `[useMultiExperimentBestRuns] Best run failed for ${experimentId}:`,
          bestRunResult.reason
        );
        setBestRunState((prev) => ({
          ...prev,
          [experimentId]: {
            ...prev[experimentId],
            experimentId,
            result: null,
            metrics: null,
            bestRunId: null,
            isLoading: false,
            error: unavailable ? null : message,
            errorCode: code,
          },
        }));
      }

      // ---- All run metrics (independent) ----
      if (allRunsMetricsResult.status === 'fulfilled') {
        const allRunsMetrics = allRunsMetricsResult.value;
        setMetricsState((prev) => ({
          ...prev,
          [experimentId]: {
            experimentId,
            metricsData: allRunsMetrics,
            isLoading: false,
            error: null,
          },
        }));
        setBestRunState((prev) => ({
          ...prev,
          [experimentId]: {
            ...prev[experimentId],
            totalRuns: allRunsMetrics.totalRuns,
            completedRuns: allRunsMetrics.completedRuns,
            failedRuns: allRunsMetrics.failedRuns,
            usedRuns: allRunsMetrics.usedRuns,
          },
        }));
      } else {
        const { message, code } = normalizeError(allRunsMetricsResult.reason);
        const unavailable = reportUnavailable(allRunsMetricsResult.reason);
        console.error(
          `[useMultiExperimentBestRuns] Metrics failed for ${experimentId}:`,
          allRunsMetricsResult.reason
        );
        setMetricsState((prev) => ({
          ...prev,
          [experimentId]: {
            ...prev[experimentId],
            experimentId,
            metricsData: null,
            isLoading: false,
            error: unavailable ? null : message,
            errorCode: code,
          },
        }));
      }
    },
    [datasetId, onUnavailable],
  );

  useEffect(() => {
    isMountedRef.current = true;

    if (!datasetId) {
      return () => {
        isMountedRef.current = false;
      };
    }

    experimentIds.forEach((expId, idx) => {
      const token = tokens[idx];
      fetchExperimentData(expId, token);
    });

    return () => {
      isMountedRef.current = false;
    };
  }, [datasetId, experimentIds.join(','), tokens.join(','), fetchExperimentData]);

  return {
    bestRunState,
    metricsState,
  };
}
