import React, { useEffect } from 'react';
import { Box, Typography, List, ListItemButton, ListItemText, IconButton, Tooltip } from '@mui/material';
import { DeleteOutline, GridView } from '@mui/icons-material';
import { useApp } from '@/context/AppContext';
import { useComparisonStore } from '@/stores/comparison';
import { useUIStore } from '@/stores/ui/uiStore.ts';
import { ExperimentStatus, WorkspaceView } from '@/types';
import StatusIndicator from './StatusIndicator';
import { fetchExperimentDetails, patchRunsWithDetails } from '@/services/experimentService';
import { useExperimentsStore } from '@/stores/experiments';

interface CompareIconButtonProps {
  exp: {
    id: string;
    experimentId?: string;
    accessToken?: string;
    experimentName?: string;
    status: ExperimentStatus;
    totalRuns?: number;
    completedRuns?: number;
    datasets?: Array<{ dataset_id: string; runs: Array<{ run_id: string; seed: number; status: ExperimentStatus; excluded?: boolean; exclusionReason?: string }> }>;
    comparable?: boolean;
    comparableReason?: string | null;
  };
  selected: boolean;
}

const CompareIconButton: React.FC<CompareIconButtonProps> = ({ exp, selected }) => {
  const basket = useComparisonStore((state) => state.basket);
  const addExperiment = useComparisonStore((state) => state.addExperiment);
  const removeExperiment = useComparisonStore((state) => state.removeExperiment);

  const runs = exp.runs ?? [];
  const hasActiveRuns = runs.some(
    (run) => run.status === ExperimentStatus.QUEUED || run.status === ExperimentStatus.RUNNING
  );
  const hasCompletedRuns = runs.some((run) => run.status === ExperimentStatus.COMPLETED);
  const canCompare = !hasActiveRuns && hasCompletedRuns && (exp.comparable ?? false);

  let blockReason: string | null = null;
  if (!canCompare) {
    if (hasActiveRuns) {
      blockReason = 'Runs still in progress';
    } else if (!hasCompletedRuns) {
      blockReason = 'No completed runs to compare';
    }
  }

  // Compute per-dataset exclusion warnings
  let datasetWarnings: string[] = [];
  if (exp.datasets && exp.comparable !== false) {
    const datasetRunGroups = exp.datasets;
    for (const ds of datasetRunGroups) {
      const dsRuns = ds.runs ?? [];
      const excludedCount = dsRuns.filter((r) => r.excluded).length;
      const totalCount = dsRuns.length;
      if (excludedCount > 0) {
        const excludedSeeds = dsRuns
          .filter((r) => r.excluded)
          .map((r) => r.seed)
          .sort();
        datasetWarnings.push(
          `Dataset ${ds.dataset_id}: ${excludedCount} of ${totalCount} runs excluded (seeds: ${excludedSeeds.join(
            ', '
          )})`
        );
      }
    }
  }

  const isInBasket = exp.experimentId ? basket.some((job) => job.id === exp.experimentId) : false;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!exp.experimentId || !exp.accessToken) return;
    if (isInBasket) {
      removeExperiment(exp.experimentId);
    } else if (canCompare) {
      addExperiment(exp.experimentId, exp.accessToken, exp.experimentName);
    }
  };

  if (!exp.experimentId) {
    return null;
  }

  const title = isInBasket
    ? 'Remove from comparison'
    : canCompare
      ? 'Add to comparison'
      : blockReason ?? 'Cannot add to comparison';

  return (
    <Tooltip title={title}>
      <span>
        <IconButton
          size="small"
          onClick={handleClick}
          disabled={!isInBasket && !canCompare}
          aria-label={title}
          sx={{
            ml: 0.5,
            color: isInBasket ? '#10B981' : selected ? '#94A3B8' : 'text.secondary',
            '&:hover': {
              color: isInBasket ? '#059669' : '#10B981',
              backgroundColor: isInBasket
                ? 'rgba(16, 185, 129, 0.08)'
                : 'rgba(13, 148, 136, 0.08)',
            },
          }}
        >
          <GridView fontSize="small" />
        </IconButton>
      </span>
      {datasetWarnings.length > 0 && (
        <Box sx={{ mt: 1, fontSize: '0.7rem', color: 'text.secondary' }}>
          {datasetWarnings.map((warn, i) => (
            <React.Fragment key={i}>
              <React.TextNode>{warn}</React.TextNode>
              {i < datasetWarnings.length - 1 && <React.TextNode>{'. '}</React.TextNode>}
            </React.Fragment>
          ))}
        </Box>
      )}
    </Tooltip>
  );
};

const ExperimentsList: React.FC = () => {
  const { experiments, activeExperimentId, setActiveExperiment, removeExperiment } = useApp();
  const updateExperimentRuns = useExperimentsStore((state) => state.updateExperimentRuns);
  const updateExperimentStatus = useExperimentsStore((state) => state.updateExperimentStatus);
  const submittedExperimentsKey = experiments
    .filter((experiment) => experiment.experimentId && experiment.accessToken)
    .map((experiment) => `${experiment.id}:${experiment.experimentId}:${experiment.accessToken}`)
    .join('|');

  useEffect(() => {
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const refreshSubmittedExperiments = async () => {
      const submittedExperiments = useExperimentsStore.getState().experiments.filter(
        (experiment) => experiment.experimentId && experiment.accessToken
      );
      const results = await Promise.all(submittedExperiments.map(async (experiment) => {
        try {
          const details = await fetchExperimentDetails(
            experiment.experimentId!,
            experiment.accessToken!,
          );
          return { experiment, details };
        } catch (error) {
          console.error(`Failed to refresh experiment ${experiment.experimentId}:`, error);
          return null;
        }
      }));

      if (cancelled) return;

      let hasActiveRuns = false;
      for (const result of results) {
        if (!result) continue;
        const { experiment, details } = result;
        updateExperimentRuns(
          experiment.id,
          patchRunsWithDetails(experiment.runs ?? [], details),
        );
        updateExperimentStatus(experiment.id, details.experiment_status);
        hasActiveRuns ||= details.experiment_status === ExperimentStatus.QUEUED ||
          details.experiment_status === ExperimentStatus.RUNNING;
      }

      if (hasActiveRuns) {
        timeout = setTimeout(refreshSubmittedExperiments, 5000);
      }
    };

    void refreshSubmittedExperiments();
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [
    submittedExperimentsKey,
    updateExperimentRuns,
    updateExperimentStatus,
  ]);

  if (experiments.length === 0) {
    return (
      <Box sx={{ px: 2, py: 3 }}>
        <Typography variant="caption" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
          No experiments yet
        </Typography>
      </Box>
    );
  }

  return (
    <List sx={{ p: 0 }}>
      {experiments.map((experiment) => {
        const isSelected = experiment.id === activeExperimentId;
        const displayText = experiment.experimentName;

        return (
          <ListItemButton
            key={experiment.id}
            selected={isSelected}
            onClick={() => {
              setActiveExperiment(experiment.id);
              useUIStore.getState().setWorkspaceView(WorkspaceView.FOCUS);
            }}
            sx={{
              py: 1,
              px: 2,
              borderRadius: 1,
              mx: 1,
              mb: 0.5,
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              '&.Mui-selected': {
                backgroundColor: 'primary.main',
                '&:hover': {
                  backgroundColor: 'primary.dark',
                },
                '& .MuiTypography-root': {
                  color: 'white',
                },
              },
            }}
          >
            <ListItemText
              primary={displayText}
              primaryTypographyProps={{
                variant: 'body2',
                fontWeight: 500,
                sx: { ml: 1.5 },
              }}
            />
            <CompareIconButton exp={experiment} selected={isSelected} />
            <IconButton
              size="small"
              onClick={(event) => {
                event.stopPropagation();
                removeExperiment(experiment.id);
              }}
              aria-label={`Delete experiment ${displayText}`}
              sx={{
                ml: 0.5,
                color: isSelected ? 'rgba(255, 255, 255, 0.85)' : 'text.secondary',
                '&:hover': {
                  color: isSelected ? 'white' : 'error.main',
                  backgroundColor: isSelected ? 'rgba(255, 255, 255, 0.12)' : 'rgba(239, 68, 68, 0.08)',
                },
              }}
            >
              <DeleteOutline fontSize="small" />
            </IconButton>
          </ListItemButton>
        );
      })}
    </List>
  );
};

export default ExperimentsList;