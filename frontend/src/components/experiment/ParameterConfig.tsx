import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Typography,
  Button,
  Paper,
  Chip,
} from '@mui/material';
import { Tune } from '@mui/icons-material';
import type { DatasetParams, DependsOnCondition, ToolParameterSchema, ToolSchema } from '@/types';
import { checkDependsOn } from '@/utils/dependsOn';
import { getEffectiveParams, areParamValuesEqual } from '@/utils/experimentParams';
import { ParameterInput } from './ParameterFields';

interface ParameterConfigProps {
  toolSchema: ToolSchema;
  datasetParams: DatasetParams;
  targetIds: string[];
  focusDatasetId: string | null;
  focusDatasetName: string | null;
  onEdit: (paramKey: string, value: unknown) => void;
}

const shouldShowParameter = (
  dependsOn: DependsOnCondition | undefined,
  currentValues: Record<string, unknown>,
): boolean => checkDependsOn(dependsOn, currentValues);

const ParameterConfig: React.FC<ParameterConfigProps> = ({
  toolSchema,
  datasetParams,
  targetIds,
  focusDatasetId,
  focusDatasetName,
  onEdit,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [focusPulse, setFocusPulse] = useState(false);
  const focusedDatasetId = focusDatasetId ?? targetIds[0] ?? null;
  const effectiveValues = useMemo(
    () => focusedDatasetId
      ? getEffectiveParams(toolSchema, datasetParams, focusedDatasetId)
      : {},
    [datasetParams, focusedDatasetId, toolSchema]
  );

  useEffect(() => {
    if (!focusDatasetId) return;
    setFocusPulse(true);
    const timer = window.setTimeout(() => setFocusPulse(false), 320);
    return () => window.clearTimeout(timer);
  }, [focusDatasetId]);

  const basicParams = Object.entries(toolSchema.parameters).filter(
    ([, param]) => param.ui_group === 'basic'
  );
  const advancedParams = Object.entries(toolSchema.parameters).filter(
    ([, param]) => param.ui_group === 'advanced'
  );
  const hasAdvanced = advancedParams.length > 0;
  const focusedTweaks = focusedDatasetId ? datasetParams[focusedDatasetId] ?? {} : {};

  const renderParameterInputs = (params: Array<[string, ToolParameterSchema]>) =>
    params.map(([paramKey, param]) => {
      if (!shouldShowParameter(param.depends_on, effectiveValues)) return null;

      const targetValues = targetIds.map((datasetId) =>
        getEffectiveParams(toolSchema, datasetParams, datasetId)[paramKey]
      );
      const isMultipleValues = targetValues.some(
        (value) => !areParamValuesEqual(value, targetValues[0])
      );
      const isModified = Object.prototype.hasOwnProperty.call(focusedTweaks, paramKey);

      return (
        <Box key={paramKey} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {isModified && (
            <Chip
              label="Modified"
              size="small"
              color="warning"
              variant="outlined"
              sx={{ alignSelf: 'flex-start', height: 20 }}
            />
          )}
          <ParameterInput
            param={param}
            value={effectiveValues[paramKey]}
            onChange={(value: unknown) => onEdit(paramKey, value)}
            isMultipleValues={isMultipleValues}
          />
        </Box>
      );
    });

  const isMultiDatasetMode = targetIds.length > 0;

  return (
    <Box
      sx={{
        animation: focusPulse ? 'focusPulseFade 320ms ease-in-out' : 'none',
        '@keyframes focusPulseFade': {
          '0%': { backgroundColor: 'rgba(25, 118, 210, 0.10)' },
          '100%': { backgroundColor: 'transparent' },
        },
      }}
    >
      {isMultiDatasetMode && focusedDatasetId && (
        <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: 'text.secondary' }}>
          Editing {targetIds.length} dataset{targetIds.length !== 1 ? 's' : ''} (Viewing:{' '}
          <Box component="span" sx={{ color: 'primary.main', fontWeight: 600 }}>
            {focusDatasetName ?? focusedDatasetId}
          </Box>
          )
        </Typography>
      )}

      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.25 }}>
        <Typography variant="h6" sx={{ fontWeight: 600 }}>
          Configure Parameters
          {isMultiDatasetMode && (
            <Typography variant="caption" sx={{ ml: 1, color: 'info.main' }}>
              ({targetIds.length} target{targetIds.length !== 1 ? 's' : ''})
            </Typography>
          )}
        </Typography>

        {hasAdvanced && (
          <Button
            size="small"
            variant={showAdvanced ? 'outlined' : 'contained'}
            color="warning"
            startIcon={<Tune fontSize="small" />}
            onClick={() => setShowAdvanced((previous) => !previous)}
          >
            {showAdvanced ? 'Hide advanced' : 'Show advanced'}
          </Button>
        )}
      </Box>

      <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1.5 }}>
        {isMultiDatasetMode
          ? `Changes apply to ${targetIds.length} target dataset${targetIds.length !== 1 ? 's' : ''}.`
          : 'Adjust the analysis parameters to optimize results for your data'}
      </Typography>

      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 2, color: 'primary.main' }}>
            Basic Settings
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {renderParameterInputs(basicParams)}
          </Box>
        </Box>

        {hasAdvanced && (
          <Paper
            elevation={0}
            sx={{
              p: 2.5,
              backgroundColor: showAdvanced ? 'rgba(0, 0, 0, 0.02)' : 'rgba(0, 0, 0, 0.01)',
              border: '1px solid',
              borderColor: showAdvanced ? 'divider' : 'rgba(0, 0, 0, 0.05)',
              transition: 'all 0.3s ease-in-out',
              opacity: showAdvanced ? 1 : 0.4,
              cursor: showAdvanced ? 'default' : 'pointer',
              position: 'relative',
              overflow: 'hidden',
              '&:hover': !showAdvanced ? {
                opacity: 0.6,
                borderColor: 'rgba(0, 0, 0, 0.1)',
              } : {},
            }}
            onClick={!showAdvanced ? () => setShowAdvanced(true) : undefined}
          >
            <Typography
              variant="subtitle2"
              sx={{
                fontWeight: 600,
                mb: 2,
                color: showAdvanced ? 'warning.main' : 'text.disabled',
                transition: 'color 0.3s ease-in-out',
              }}
            >
              Advanced Settings
            </Typography>

            {!showAdvanced && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: 200,
                  flexDirection: 'column',
                  gap: 1,
                }}
              >
                <Tune sx={{ fontSize: 40, color: 'text.disabled', opacity: 0.3 }} />
                <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                  Click to expand
                </Typography>
              </Box>
            )}

            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
                opacity: showAdvanced ? 1 : 0,
                transform: showAdvanced ? 'translateY(0)' : 'translateY(-10px)',
                transition: 'all 0.3s ease-in-out',
                pointerEvents: showAdvanced ? 'auto' : 'none',
              }}
            >
              {renderParameterInputs(advancedParams)}
            </Box>
          </Paper>
        )}
      </Box>
    </Box>
  );
};

export default ParameterConfig;
