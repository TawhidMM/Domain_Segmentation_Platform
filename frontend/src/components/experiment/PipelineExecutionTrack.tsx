import React, { useCallback, useMemo, useState } from 'react';
import { v4 as uuid4 } from 'uuid';
import { Box, Button, Stepper, Step, StepLabel, Divider, Tooltip, Paper, Typography, IconButton, Alert } from '@mui/material';
import { ArrowBack, ArrowForward, Add, Edit } from '@mui/icons-material';
import { usePipelineStore } from '@/stores/pipeline';
import { useExperimentsStore } from '@/stores/experiments';
import { useUIStore } from '@/stores/ui/uiStore.ts';
import { ExperimentStatus, WorkspaceView } from '@/types';
import type { Experiment, ToolSchema } from '@/types';
import { validateExperimentParams } from '@/utils/experimentParams';
import ParameterConfig from './ParameterConfig';
import DatasetMembershipPicker from './DatasetMembershipPicker';
import DatasetSelectionBar from './DatasetSelectionBar';
import ToolSelector from './ToolSelector';
import SeedConfigDialog from './SeedConfigDialog';

const steps = ['Select Tool', 'Configure Parameters'];

interface PipelineExecutionTrackProps {
  availableDatasets: Array<{ id: string; name: string }>;
}

const PipelineExecutionTrack: React.FC<PipelineExecutionTrackProps> = ({ availableDatasets }) => {
  const toolSchema = usePipelineStore((state) => state.toolSchema);
  const activeStep = usePipelineStore((state) => state.activeStep);
  const seedList = usePipelineStore((state) => state.seedList);
  const datasetIds = usePipelineStore((state) => state.datasetIds);
  const datasetParams = usePipelineStore((state) => state.datasetParams);
  const targetIds = usePipelineStore((state) => state.targetIds);
  const focusDatasetId = usePipelineStore((state) => state.focusDatasetId);
  const editingExperimentId = usePipelineStore((state) => state.editingExperimentId);
  const selectTool = usePipelineStore((state) => state.selectTool);
  const setSeedList = usePipelineStore((state) => state.setSeedList);
  const setActiveStep = usePipelineStore((state) => state.setActiveStep);
  const setDatasetIds = usePipelineStore((state) => state.setDatasetIds);
  const setTargets = usePipelineStore((state) => state.setTargets);
  const editParam = usePipelineStore((state) => state.editParam);
  const resetBuilderState = usePipelineStore((state) => state.resetBuilderState);
  const handleStepBack = usePipelineStore((state) => state.handleStepBack);
  const addExperiment = useExperimentsStore((state) => state.addExperiment);
  const updateExperiment = useExperimentsStore((state) => state.updateExperiment);
  const setWorkspaceView = useUIStore((state) => state.setWorkspaceView);

  const [seedDialogOpen, setSeedDialogOpen] = useState(false);
  const [paramErrors, setParamErrors] = useState<string[]>([]);

  const handleToolSelect = useCallback((schema: ToolSchema) => {
    selectTool(schema);
    setParamErrors([]);
  }, [selectTool]);

  const memberDatasets = useMemo(
    () => datasetIds.map((id) => {
      const dataset = availableDatasets.find((item) => item.id === id);
      return { id, name: dataset?.name ?? id };
    }),
    [availableDatasets, datasetIds]
  );
  const focusedDatasetName = useMemo(
    () => memberDatasets.find((dataset) => dataset.id === focusDatasetId)?.name ?? null,
    [focusDatasetId, memberDatasets]
  );

  const handleCreateExperiment = useCallback(() => {
    if (!toolSchema) return;

    const validation = validateExperimentParams(
      toolSchema,
      datasetIds,
      datasetParams,
      (datasetId) => memberDatasets.find((dataset) => dataset.id === datasetId)?.name ?? datasetId,
    );
    if (!validation.valid) {
      setParamErrors(validation.errors);
      return;
    }

    setParamErrors([]);
    const savedDatasetParams = Object.fromEntries(
      datasetIds.map((datasetId) => [
        datasetId,
        { ...(datasetParams[datasetId] ?? {}) },
      ])
    );

    if (editingExperimentId) {
      updateExperiment(editingExperimentId, {
        datasetParams: savedDatasetParams,
        seedList: [...seedList],
      });
    } else {
      const experiment: Experiment = {
        id: uuid4(),
        toolId: toolSchema.tool_id,
        experimentName: toolSchema.label,
        toolSchema,
        datasetIds: [...datasetIds],
        datasetParams: savedDatasetParams,
        seedList: [...seedList],
        status: ExperimentStatus.NOT_SUBMITTED,
        createdAt: new Date(),
        completedAt: null,
        result: null,
        metrics: null,
      };
      addExperiment(experiment);
    }

    resetBuilderState();
    setWorkspaceView(WorkspaceView.FOCUS);
  }, [
    toolSchema,
    datasetIds,
    datasetParams,
    memberDatasets,
    editingExperimentId,
    updateExperiment,
    seedList,
    addExperiment,
    resetBuilderState,
    setWorkspaceView,
  ]);

  const allSeedsValid = seedList.length > 0 && seedList.every((seed) => Number.isInteger(seed) && seed > 0);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
      <Stepper activeStep={activeStep}>
        {steps.map((label) => (
          <Step key={label}>
            <StepLabel>{label}</StepLabel>
          </Step>
        ))}
      </Stepper>

      {activeStep === 0 && (
        <ToolSelector selectedToolId={toolSchema?.tool_id ?? null} onSelectTool={handleToolSelect} />
      )}

      {activeStep === 1 && toolSchema && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <DatasetMembershipPicker
            availableDatasets={availableDatasets.map(({ id, name }) => ({ datasetId: id, datasetName: name }))}
            datasetIds={datasetIds}
            onChange={setDatasetIds}
            disabled={Boolean(editingExperimentId)}
          />

          {datasetIds.length > 1 && (
            <DatasetSelectionBar
              availableDatasets={memberDatasets}
              targetIds={targetIds}
              focusDatasetId={focusDatasetId}
              onTargetsChange={setTargets}
            />
          )}

          <Divider />

          <Paper
            elevation={0}
            sx={{
              p: 2,
              backgroundColor: 'rgba(25, 103, 210, 0.02)',
              border: '1px solid',
              borderColor: seedList.length === 0 ? 'error.main' : 'primary.light',
              borderRadius: 1,
              cursor: 'pointer',
              '&:hover': {
                backgroundColor: seedList.length === 0 ? 'rgba(211, 47, 47, 0.04)' : 'rgba(25, 103, 210, 0.04)',
              },
            }}
            onClick={() => setSeedDialogOpen(true)}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, color: 'primary.main' }}>
                  Global Settings
                </Typography>
                <Typography variant="caption" sx={{ color: seedList.length === 0 ? 'error.main' : 'text.secondary' }}>
                  {seedList.length === 0
                    ? 'Required: Set seeds to create experiment'
                    : `${seedList.length} run${seedList.length !== 1 ? 's' : ''} configured`}
                </Typography>
              </Box>
              <IconButton size="small" color={seedList.length === 0 ? 'error' : 'primary'}>
                <Edit fontSize="small" />
              </IconButton>
            </Box>
          </Paper>

          <SeedConfigDialog
            open={seedDialogOpen}
            onClose={() => setSeedDialogOpen(false)}
            seedList={seedList}
            onSeedChange={setSeedList}
          />

          {paramErrors.length > 0 && (
            <Alert severity="error">
              <ul>
                {paramErrors.map((error, index) => <li key={index}>{error}</li>)}
              </ul>
            </Alert>
          )}

          {datasetIds.length > 0 && focusDatasetId ? (
            <ParameterConfig
              toolSchema={toolSchema}
              datasetParams={datasetParams}
              targetIds={targetIds}
              focusDatasetId={focusDatasetId}
              focusDatasetName={focusedDatasetName}
              onEdit={editParam}
            />
          ) : (
            <Box
              sx={{
                p: 4,
                textAlign: 'center',
                backgroundColor: 'action.hover',
                borderRadius: 1,
                border: '1px dashed',
                borderColor: 'divider',
              }}
            >
              <Box sx={{ color: 'text.secondary' }}>
                Select at least one dataset above to configure parameters
              </Box>
            </Box>
          )}
        </Box>
      )}

      <Box
        sx={{
          position: 'sticky',
          bottom: 0,
          marginTop: 'auto',
          zIndex: 5,
          backgroundColor: 'background.paper',
          borderTop: '1px solid',
          borderColor: 'divider',
          py: 2,
          px: 2,
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <Button variant="outlined" startIcon={<ArrowBack />} onClick={handleStepBack}>
            Back
          </Button>

          {activeStep < steps.length - 1 ? (
            <Button
              variant="contained"
              endIcon={<ArrowForward />}
              onClick={() => setActiveStep(activeStep + 1)}
              disabled={!toolSchema}
            >
              Continue
            </Button>
          ) : (
            <Tooltip title={!allSeedsValid ? 'Set seed to create experiment' : undefined}>
              <span>
                <Button
                  variant="contained"
                  startIcon={<Add />}
                  onClick={handleCreateExperiment}
                  disabled={!toolSchema || datasetIds.length === 0 || !allSeedsValid}
                >
                  {editingExperimentId ? 'Save Experiment' : 'Create Experiment'}
                </Button>
              </span>
            </Tooltip>
          )}
        </Box>
      </Box>
    </Box>
  );
};

export default PipelineExecutionTrack;
