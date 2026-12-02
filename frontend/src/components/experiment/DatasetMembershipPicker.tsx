import React, { useMemo } from 'react';
import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';

interface DatasetMembershipPickerProps {
  availableDatasets: Array<{ datasetId: string; datasetName: string }>;
  datasetIds: string[];
  onChange: (datasetIds: string[]) => void;
  disabled?: boolean;
}

const DatasetMembershipPicker: React.FC<DatasetMembershipPickerProps> = ({
  availableDatasets,
  datasetIds,
  onChange,
  disabled = false,
}) => {
  const allSelected = useMemo(
    () => availableDatasets.length > 0 && datasetIds.length === availableDatasets.length,
    [availableDatasets.length, datasetIds.length]
  );
  const datasets = disabled
    ? datasetIds.map((datasetId) =>
        availableDatasets.find((dataset) => dataset.datasetId === datasetId) ?? {
          datasetId,
          datasetName: datasetId,
        }
      )
    : availableDatasets;

  const toggleAll = () => {
    onChange(allSelected ? [] : availableDatasets.map((dataset) => dataset.datasetId));
  };

  const toggleDataset = (datasetId: string) => {
    onChange(
      datasetIds.includes(datasetId)
        ? datasetIds.filter((id) => id !== datasetId)
        : [...datasetIds, datasetId]
    );
  };

  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2" sx={{ fontWeight: 600, color: 'primary.main' }}>
        Datasets in Experiment
      </Typography>
      {disabled ? (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          Membership is fixed after experiment creation.
        </Typography>
      ) : (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          Choose which datasets this experiment will run.
        </Typography>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {!disabled && (
          <Chip
            label="ALL"
            onClick={toggleAll}
            disabled={availableDatasets.length === 0}
            variant={allSelected ? 'filled' : 'outlined'}
            color={allSelected ? 'primary' : 'default'}
            sx={{ height: 32, '& .MuiChip-label': { px: 1.5, fontWeight: 600 } }}
          />
        )}
        {datasets.map((dataset) => {
          const selected = datasetIds.includes(dataset.datasetId);
          return (
            <Tooltip key={dataset.datasetId} title={dataset.datasetName} arrow>
              <Chip
                label={dataset.datasetName}
                onClick={() => toggleDataset(dataset.datasetId)}
                disabled={disabled}
                variant={selected ? 'filled' : 'outlined'}
                color={selected ? 'primary' : 'default'}
                sx={{
                  height: 32,
                  maxWidth: 200,
                  opacity: selected ? 1 : 0.6,
                  '& .MuiChip-label': {
                    px: 1.5,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                }}
              />
            </Tooltip>
          );
        })}
      </Box>
      {datasetIds.length === 0 && (
        <Typography variant="caption" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
          Select at least one dataset to configure parameters.
        </Typography>
      )}
    </Stack>
  );
};

export default DatasetMembershipPicker;
