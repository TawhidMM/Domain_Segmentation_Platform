import React, { useMemo } from 'react';
import { Box, Typography, Button, Divider, Chip, Tooltip } from '@mui/material';
import { Add, CloudUpload, Science, GridView } from '@mui/icons-material';
import { useApp } from '@/context/AppContext';
import { useDatasetStore } from '@/stores/dataset';
import { useUIStore } from '@/stores/ui/uiStore.ts';
import { useComparisonStore } from '@/stores/comparison';
import { ExperimentStatus, WorkspaceView, DatasetUploadStatus } from '@/types';
import ExperimentsList from './ExperimentsList';

/**
 * Returns true when every dataset present is in SUCCESS state.
 * Used to gate actions that require all uploads/validations to be complete.
 */
export function areAllDatasetsSuccessful(datasets: Array<{ status: DatasetUploadStatus }>): boolean {
  return datasets.length > 0 && datasets.every((d) => d.status === DatasetUploadStatus.SUCCESS);
}

const LeftPanel: React.FC = () => {
  const isDatasetReady = useDatasetStore((state) => state.isDatasetReady);
  const datasets = useDatasetStore((state) => state.datasets);
  const { startNewExperiment, experiments } = useApp();
  const count = useComparisonStore((state) => state.basket.length);

  const unsubmittedCount = useMemo(() => experiments.filter((e) => e.status === ExperimentStatus.NOT_SUBMITTED).length, [experiments]);
  const completedCount = useMemo(() => experiments.filter((e) => e.status === ExperimentStatus.COMPLETED).length, [experiments]);

  return (
    <Box
      sx={{
        width: 240,
        height: '100%',
        backgroundColor: '#F1F5F9',
        borderRight: '1px solid',
        borderColor: 'divider',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Dataset Status */}
      <Box sx={{ p: 2 }}>
        <Typography
          variant="caption"
          sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}
        >
          Dataset
        </Typography>
        <Box
          onClick={() => useUIStore.getState().setWorkspaceView(WorkspaceView.UPLOAD)}
          sx={{
            mt: 1,
            p: 1.5,
            borderRadius: 1.5,
            backgroundColor: isDatasetReady() ? 'rgba(13, 148, 136, 0.1)' : 'white',
            border: '1px solid',
            borderColor: isDatasetReady() ? 'primary.main' : 'divider',
            cursor: 'pointer',
            transition: 'all 0.2s',
            '&:hover': {
              borderColor: 'primary.main',
            },
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <CloudUpload sx={{ fontSize: 18, color: isDatasetReady() ? 'primary.main' : 'text.secondary' }} />
              <Typography variant="body2" fontWeight={500}>
                {isDatasetReady() ? 'Dataset Ready' : 'Upload Required'}
              </Typography>
            </Box>
            <Typography variant="caption" sx={{ color: 'text.disabled', fontSize: '0.65rem' }}>
              Manage
            </Typography>
          </Box>
        </Box>
      </Box>

      <Divider />

      {/* Experiments Section */}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Science sx={{ fontSize: 16, color: 'text.secondary' }} />
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase' }}>
              Experiments
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            {count > 0 && completedCount > 0 && (
              <Tooltip title={`${count} experiment${count !== 1 ? 's' : ''} selected for comparison. Click 'Compare Now' in the floating bar to view.`}>
                <Chip
                  icon={<GridView fontSize="small" />}
                  label={count}
                  size="small"
                  sx={{
                    height: 20,
                    fontSize: '0.65rem',
                    fontWeight: 600,
                    bgcolor: 'rgba(16, 185, 129, 0.15)',
                    color: '#059669',
                  }}
                />
              </Tooltip>
            )}
            {unsubmittedCount > 0 && (
              <Chip
                label={unsubmittedCount}
                size="small"
                sx={{
                  height: 18,
                  minWidth: 18,
                  fontSize: '0.65rem',
                  fontWeight: 600,
                  bgcolor: 'warning.main',
                  color: 'white',
                }}
              />
            )}
          </Box>
        </Box>

        <Box sx={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          <ExperimentsList />
        </Box>

        <Box sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider' }}>
          <Button
            variant="contained"
            fullWidth
            startIcon={<Add />}
            onClick={startNewExperiment}
            disabled={!areAllDatasetsSuccessful(datasets)}
            sx={{
              py: 1,
              fontSize: '0.8125rem',
            }}
          >
            New Experiment
          </Button>
        </Box>
      </Box>
    </Box>
  );
};

export default LeftPanel;
