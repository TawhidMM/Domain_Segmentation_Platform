import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Container, Typography, Chip, Button, CircularProgress, Tabs, Tab, Tooltip } from '@mui/material';
import {
  GridView,
  BarChart as BarChartIcon,
  TableChart as TableChartIcon,
  MapOutlined as MapIcon,
  CompareArrows as CompareArrowsIcon,
  DonutSmall as DonutSmallIcon,
} from '@mui/icons-material';
import { Link2, Check } from 'lucide-react';
import { useMultiExperimentBestRuns } from '@/hooks/useMultiExperimentBestRuns';
import { useCompareJobsParams } from '@/hooks/useCompareJobsParams';
import { useDragAndDrop } from '@/hooks/useDragAndDrop';
import { useManageComparingExperiments } from '@/hooks/useManageComparingExperiments.ts';
import CompareExperimentList from '@/components/visualization/CompareExperimentList';
import SpatialPlot from '@/components/visualization/SpatialPlot';
import MetricsTab from '@/components/visualization/metrics/MetricsTab';
import SpatialConsensusVisualization from '@/components/visualization/SpatialConsensusVisualization';
import DomainComparisonTab from '@/components/visualization/domainComparison/DomainComparisonTab';
import OverlayDomainTab from '@/components/compare/overlayDomain/OverlayDomainTab';
import {
  downloadCompareMetricBoxplots,
  fetchConsensusData,
  validateComparison,
} from '@/services/experimentService';
import { ComparisonDatasetProvider, useComparisonDataset } from '@/context/ComparisonDatasetContext';
import { toast } from 'sonner';
import {
  ComparisonValidationItem,
  ConsensusResponse,
  ExperimentRequest,
  RunAvailabilityReason,
} from '@/types';
import { useComparisonStore } from '@/stores/comparison';

const MINIMUM_COMPARISON_EXPERIMENTS = 2;

function getErrorDetails(error: unknown): {
  status?: number;
  experimentId?: string;
} {
  const response = (error as {
    response?: {
      status?: number;
      data?: { detail?: unknown };
    };
  } | null)?.response;
  const detail = response?.data?.detail;
  const experimentId =
    detail && typeof detail === 'object' && 'experiment_id' in detail &&
    typeof detail.experiment_id === 'string'
      ? detail.experiment_id
      : undefined;
  return { status: response?.status, experimentId };
}

const reasonText: Record<RunAvailabilityReason, string> = {
  in_progress: 'Runs still in progress',
  no_completed_runs: 'No completed runs to compare',
  not_found: 'Experiment not found or access is unavailable',
  data_expired: 'Experiment output files are unavailable',
};

interface ComparisonValidationBannerProps {
  invalidExperiments: ComparisonValidationItem[];
  validCount: number;
  onRemoveInvalid: () => void;
  onGoBack: () => void;
}

const ComparisonValidationBanner: React.FC<ComparisonValidationBannerProps> = ({
  invalidExperiments,
  validCount,
  onRemoveInvalid,
  onGoBack,
}) => (
  <Alert
    severity="warning"
    action={
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {validCount >= MINIMUM_COMPARISON_EXPERIMENTS && invalidExperiments.length > 0 && (
          <Button color="inherit" size="small" onClick={onRemoveInvalid}>
            Remove invalid and continue
          </Button>
        )}
        <Button color="inherit" size="small" onClick={onGoBack}>
          Go back
        </Button>
      </Box>
    }
    sx={{ mx: 2, mt: 2, alignItems: 'center' }}
  >
    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
      {invalidExperiments.length > 0
        ? 'Some experiments can no longer be compared.'
        : 'At least two comparable experiments are required.'}
    </Typography>
    {invalidExperiments.map((experiment) => (
      <Typography key={experiment.id} variant="body2">
        {experiment.name || experiment.id}: {experiment.reason ? reasonText[experiment.reason] : 'Unavailable'}
      </Typography>
    ))}
  </Alert>
);

interface ComparePageContentProps {
  experimentIds: string[];
  tokens: string[];
  validExperiments: ComparisonValidationItem[];
  invalidExperiments: ComparisonValidationItem[];
  endpointIssue: boolean;
  onEndpointError: (experimentId?: string) => void;
  onRemoveInvalid: () => void;
  onGoBack: () => void;
}

const ComparePageContent: React.FC<ComparePageContentProps> = ({
  experimentIds,
  tokens,
  validExperiments,
  invalidExperiments,
  endpointIssue,
  onEndpointError,
  onRemoveInvalid,
  onGoBack,
}) => {
  const [, setSearchParams] = useSearchParams();
  const [isExportingMetrics, setIsExportingMetrics] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'plots' | 'metrics' | 'consensus' | 'domain-comparison' | 'overlay-domain-map'
  >('plots');
  const [consensusData, setConsensusData] = useState<ConsensusResponse>(null);
  const [consensusLoading, setConsensusLoading] = useState(false);
  const [consensusError, setConsensusError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const copyLink = useCallback(async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API not available');
      }

      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      toast.success('Link copied to clipboard!');
      setTimeout(() => setCopied(false), 2000);
    }
    catch (error) {
      toast.error('Failed to copy link');
    }
  }, []);

  // Get dataset context
  const { selectedDataset } = useComparisonDataset();

  // Drag and drop functionality
  const { isDragging, isDragOver, handleDragStart, handleDragOver, handleDragLeave, handleDrop, handleDragEnd } =
    useDragAndDrop();

  // Job reordering and removal
  const { handleReorderExperiment, handleRemoveExperiment } = useManageComparingExperiments({ experimentIds, tokens, setSearchParams });

  // Fetch best-run results and all metrics for experiments
  const { bestRunState, metricsState } = useMultiExperimentBestRuns(
    experimentIds,
    tokens,
    selectedDataset,
    onEndpointError,
  );

  const consensusExperiments = useMemo(() => {
    if (experimentIds.length < 2) {
      return [];
    }

    return experimentIds
      .map((experimentId, index) => ({
        experiment_id: experimentId,
        token: tokens[index],
      }))
      .filter((item) => item.token);
  }, [experimentIds, tokens]);

  // Fetch consensus data from backend
  useEffect(() => {
    if (consensusExperiments.length < 2 || !selectedDataset) {
      setConsensusData(null);
      return;
    }

    const loadConsensusData = async () => {
      setConsensusLoading(true);
      setConsensusError(null);
      try {
        const data = await fetchConsensusData(consensusExperiments, selectedDataset);
        setConsensusData(data);
      } catch (error) {
        console.error('Error fetching consensus data:', error);
        const details = getErrorDetails(error);
        if (details.status === 404 || details.status === 409) {
          onEndpointError(details.experimentId);
          setConsensusError(null);
        } else {
          setConsensusError(error instanceof Error ? error.message : 'Unknown error');
        }
        setConsensusData(null);
      } finally {
        setConsensusLoading(false);
      }
    };

    loadConsensusData();
  }, [consensusExperiments, selectedDataset, onEndpointError]);

  const handleDownloadMetrics = useCallback(async () => {
    if (experimentIds.length < 2) {
      toast.error('At least 2 experiments required');
      return;
    }

    const experiments = experimentIds
      .map((experimentId, index) => ({
        experiment_id: experimentId,
        token: tokens[index],
      }))
      .filter((item) => item.token);

    if (experiments.length < 2) {
      toast.error('Missing access tokens for selected experiments');
      return;
    }

    setIsExportingMetrics(true);
    try {
      // const blob = await exportComparisonMetrics(comparisonPayload);
      const blob = await downloadCompareMetricBoxplots(experiments);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'metric_boxplots.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success('Metrics exported successfully!');
    } catch (error) {
      console.error('Failed to export metrics:', error);
      const details = getErrorDetails(error);
      if (details.status === 404 || details.status === 409) {
        onEndpointError(details.experimentId);
      } else {
        toast.error('Failed to export metrics. Please try again.');
      }
    } finally {
      setIsExportingMetrics(false);
    }
  }, [experimentIds, tokens, onEndpointError]);

  // Filter experiments with results for plot display
  const experimentsWithResults = experimentIds
    .map((expId) => ({
      id: expId,
      result: bestRunState[expId]?.result ?? null,
      metrics: bestRunState[expId]?.metrics ?? null,
    }))
    .filter((exp) => exp.result);

  // Whether any experiment is still fetching best-run/metrics data.
  const allLoading = experimentIds.some(
    (expId) =>
      bestRunState[expId]?.isLoading || metricsState[expId]?.isLoading
  );

  // First error message once loading has finished for all experiments.
  const loadError = !allLoading
    ? experimentIds.reduce((acc: string | null, expId) => {
        if (acc) return acc;
        const br = bestRunState[expId];
        const ms = metricsState[expId];
        return br?.error || ms?.error || null;
      }, null)
    : null;

  // Keep the plot width stable while results load so Plotly does not capture
  // a full-width baseline before the grid becomes two columns.
  const gridCols = 2;

  // Prepare metrics data for MetricsTable and MetricsBarCharts
  const experimentMetricsData = experimentIds.map((expId) => ({
    experimentId: expId,
    experimentName: bestRunState[expId]?.result?.experimentName,
    totalRuns: bestRunState[expId]?.totalRuns || 0,
    failedRuns: bestRunState[expId]?.failedRuns || 0,
    metricsData: metricsState[expId]?.metricsData || null,
  }));

  const toolSelections = useMemo(
    () =>
      experimentIds.map((expId, index) => ({
        experiment_id: expId,
        token: tokens[index],
        tool_name: bestRunState[expId]?.result?.experimentName,
      })),
    [experimentIds, tokens, bestRunState],
  );

  return (
    <Box sx={{ display: 'flex', height: '100vh', flexDirection: 'column' }}>
      {endpointIssue && invalidExperiments.length === 0 && (
        <Alert severity="warning" sx={{ mx: 2, mt: 2 }}>
          The selected comparison data is unavailable for this dataset. Try selecting another dataset.
        </Alert>
      )}
      {invalidExperiments.length > 0 && (
        <ComparisonValidationBanner
          invalidExperiments={invalidExperiments}
          validCount={validExperiments.length}
          onRemoveInvalid={onRemoveInvalid}
          onGoBack={onGoBack}
        />
      )}
      {/* Header */}
      <Box
        sx={{
          px: 3,
          py: 1.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'white',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 2, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexShrink: 0, minHeight: 40 }}>
            <GridView sx={{ fontSize: 24 }} />
            <Typography variant="h6" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
              Compare Experiments
            </Typography>
            <Chip
              label={`${experimentIds.length} experiments`}
              size="small"
              sx={{ bgcolor: 'primary.light', color: 'white', fontWeight: 600 }}
            />
          </Box>

          <Tabs
            value={activeTab}
            onChange={(_, newValue) => setActiveTab(newValue)}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{
              flex: 1,
              minHeight: 42,
              ml: { xs: 0, md: 5 },
              '& .MuiTab-root': {
                textTransform: 'none',
                fontWeight: 500,
                fontSize: '0.8125rem',
                minHeight: 42,
                px: 1.5,
              },
            }}
          >
            <Tab
              label="Plots"
              value="plots"
              icon={<BarChartIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
            />
            <Tab
              label="Metrics"
              value="metrics"
              icon={<TableChartIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
            />
            <Tab
              label="Consensus"
              value="consensus"
              icon={<MapIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
            />
            <Tab
              label="Domain Comparison"
              value="domain-comparison"
              icon={<CompareArrowsIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
            />
            <Tab
              label="Overlay Domain Map"
              value="overlay-domain-map"
              icon={<DonutSmallIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
            />
          </Tabs>

          <Box sx={{ flexShrink: 0, mt: 0.5 }}>
            <Tooltip title="Copy this URL to bookmark and access results later">
              <Button
                size="small"
                variant="outlined"
                startIcon={copied ? <Check size={16} /> : <Link2 size={16} />}
                onClick={copyLink}
                sx={{ py: 0.8, textTransform: 'none', fontWeight: 600 }}
              >
                {copied ? 'Copied!' : 'Copy Link'}
              </Button>
            </Tooltip>
          </Box>
        </Box>
      </Box>

      {/* Main Content */}
      <Box sx={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* Left Panel */}
        <CompareExperimentList onRemoveExperiment={handleRemoveExperiment} />

        {/* Right Content */}
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
          {/* Plots Tab */}
          {activeTab === 'plots' && (
            <Box sx={{ p: 4, flex: 1, overflow: 'auto' }}>
              {experimentsWithResults.length === 0 ? (
                <Box
                  sx={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'column',
                  }}
                >
                  {allLoading ? (
                    <>
                      <CircularProgress size={48} sx={{ mb: 2 }} />
                      <Typography variant="h6" sx={{ color: 'text.secondary', mb: 1 }}>
                        Loading Results
                      </Typography>
                      <Typography variant="body2" sx={{ color: 'text.disabled' }}>
                        Fetching best-run results...
                      </Typography>
                    </>
                  ) : (
                    <Typography
                      variant="body2"
                      sx={{ color: 'error.main', textAlign: 'center' }}
                    >
                      {loadError || 'No results available'}
                    </Typography>
                  )}
                </Box>
              ) : (
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                    gap: 3,
                  }}
                >
                  {experimentsWithResults.map((exp) => {
                    const dragging = isDragging(exp.id);
                    const dragOver = isDragOver(exp.id);

                    return (
                      <Box
                        key={exp.id}
                        draggable
                        onDragStart={() => handleDragStart(exp.id)}
                        onDragOver={(e) => handleDragOver(e, exp.id)}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDrop(e, exp.id, handleReorderExperiment)}
                        onDragEnd={handleDragEnd}
                        sx={{
                          minWidth: 0,
                          cursor: 'grab',
                          opacity: dragging ? 0.5 : 1,
                          transform: dragOver && !dragging ? 'scale(0.98)' : 'scale(1)',
                          transition: 'all 0.2s ease',
                          border: dragOver && !dragging ? '2px dashed' : '2px solid transparent',
                          borderColor: dragOver && !dragging ? 'primary.main' : 'transparent',
                          borderRadius: 2,
                          p: dragOver && !dragging ? 1 : 0,
                          '&:active': {
                            cursor: 'grabbing',
                          },
                          '&:hover': {
                            boxShadow: dragging ? 'none' : 2,
                          },
                        }}
                      >
                        <Box sx={{ p: 2, border: '1px solid #e0e0e0', borderRadius: 2 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                            <Typography variant="h6" sx={{ fontWeight: 700 }}>
                              {exp.result?.experimentName}
                            </Typography>
                            {(() => {
                              const counts = validExperiments.find((item) => item.id === exp.id);
                              const token = tokens[experimentIds.indexOf(exp.id)];
                              return counts && counts.failedRuns > 0 ? (
                                <Chip
                                  component={Link}
                                  to={`/experiment/${exp.id}?t=${token}`}
                                  clickable
                                  size="small"
                                  label={`${counts.usedRuns} of ${counts.totalRuns} runs used`}
                                  sx={{ fontSize: '0.7rem' }}
                                />
                              ) : null;
                            })()}
                          </Box>
                          <SpatialPlot
                            result={exp.result}
                            metrics={exp.metrics}
                            title={exp.result?.experimentName}
                            height={500}
                            showLegend={false}
                            compact
                          />
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
          )}

          {/* Metrics Tab */}
          {activeTab === 'metrics' && (
            <Box sx={{ p: 4, flex: 1, overflow: 'auto' }}>
              {experimentsWithResults.length === 0 ? (
                <Box
                  sx={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'column',
                  }}
                >
                  {allLoading ? (
                    <>
                      <CircularProgress size={48} sx={{ mb: 2 }} />
                      <Typography variant="h6" sx={{ color: 'text.secondary', mb: 1 }}>
                        Loading Metrics
                      </Typography>
                      <Typography variant="body2" sx={{ color: 'text.disabled' }}>
                        Fetching metrics...
                      </Typography>
                    </>
                  ) : (
                    <Typography
                      variant="body2"
                      sx={{ color: 'error.main', textAlign: 'center' }}
                    >
                      {loadError || 'No results available'}
                    </Typography>
                  )}
                </Box>
              ) : (
                <MetricsTab
                  experimentMetrics={experimentMetricsData}
                  experimentIds={experimentIds}
                  onDownloadAll={handleDownloadMetrics}
                  isExporting={isExportingMetrics}
                />
              )}
            </Box>
          )}

          {/* Consensus Tab */}
          {activeTab === 'consensus' && (
            <Box sx={{ p: 4, flex: 1, overflow: 'auto' }}>
              {consensusError && (
                <Box
                  sx={{
                    p: 2,
                    bgcolor: 'error.light',
                    borderRadius: 1,
                    mb: 2,
                    color: 'error.main',
                  }}
                >
                  <Typography variant="body2">Error: {consensusError}</Typography>
                </Box>
              )}
              {consensusLoading ? (
                <Box
                  sx={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'column',
                  }}
                >
                  <CircularProgress size={48} sx={{ mb: 2 }} />
                  <Typography variant="h6" sx={{ color: 'text.secondary', mb: 1 }}>
                    Loading Consensus
                  </Typography>
                  <Typography variant="body2" sx={{ color: 'text.disabled' }}>
                    Building consensus predictions...
                  </Typography>
                </Box>
              ) : consensusData ? (
                <SpatialConsensusVisualization
                  data={consensusData}
                  isLoading={consensusLoading}
                />
              ) : (
                <Box
                  sx={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'column',
                  }}
                >
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    No consensus data available
                  </Typography>
                </Box>
              )}
            </Box>
          )}

          {/* Domain Comparison Tab */}
          {activeTab === 'domain-comparison' && (
            <Box sx={{ p: 4, flex: 1, overflow: 'auto' }}>
              <DomainComparisonTab
                tools={toolSelections}
                onEndpointError={onEndpointError}
              />
            </Box>
          )}

          {/* Overlay Domain Map Tab */}
          {activeTab === 'overlay-domain-map' && (
            <Box sx={{ p: 4, flex: 1, overflow: 'auto' }}>
              <OverlayDomainTab
                tools={toolSelections}
                onEndpointError={onEndpointError}
              />
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
};

/**
 * Wrapper component that provides the ComparisonDatasetProvider context
 */
const ComparePage: React.FC = () => {
  const { experimentIds, tokens } = useCompareJobsParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [validationItems, setValidationItems] = useState<ComparisonValidationItem[] | null>(null);
  const [validationLoading, setValidationLoading] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [endpointIssue, setEndpointIssue] = useState(false);
  const requestedExperiments = useMemo<ExperimentRequest[]>(
    () => experimentIds.map((experiment_id, index) => ({
      experiment_id,
      token: tokens[index] ?? '',
    })),
    [experimentIds, tokens],
  );

  const refreshValidation = useCallback(async () => {
    if (requestedExperiments.length === 0) {
      setValidationItems([]);
      setValidationError(null);
      setValidationLoading(false);
      return;
    }

    setValidationLoading(true);
    try {
      const response = await validateComparison(requestedExperiments);
      setValidationItems(response.experiments);
      if (response.experiments.some((item) => !item.comparable)) {
        setEndpointIssue(false);
      }
      setValidationError(null);
    } catch (error) {
      console.error('Failed to validate comparison:', error);
      setValidationItems(null);
      setValidationError('Could not validate these experiments. Go back and try again.');
    } finally {
      setValidationLoading(false);
    }
  }, [requestedExperiments]);

  useEffect(() => {
    void refreshValidation();
  }, [refreshValidation]);

  const handleEndpointError = useCallback(() => {
    setEndpointIssue(true);
    void refreshValidation();
  }, [refreshValidation]);

  const validExperiments = useMemo(
    () => (validationItems ?? []).filter((item) => item.comparable),
    [validationItems],
  );
  const invalidExperiments = useMemo(
    () => (validationItems ?? []).filter((item) => !item.comparable),
    [validationItems],
  );
  const validPairs = useMemo(() => {
    const validIds = new Set(validExperiments.map((item) => item.id));
    return requestedExperiments.filter((item) => validIds.has(item.experiment_id));
  }, [requestedExperiments, validExperiments]);

  const handleRemoveInvalid = useCallback(() => {
    setEndpointIssue(false);
    const validIds = new Set(validExperiments.map((item) => item.id));
    const validPairs = requestedExperiments.filter((item) => validIds.has(item.experiment_id));
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('ids', validPairs.map((item) => item.experiment_id).join(','));
    nextParams.set('tokens', validPairs.map((item) => item.token).join(','));
    setSearchParams(nextParams, { replace: true });
    useComparisonStore.getState().removeExperiments(
      invalidExperiments.map((item) => item.id),
    );
  }, [
    validExperiments,
    requestedExperiments,
    searchParams,
    setSearchParams,
    invalidExperiments,
  ]);

  const handleGoBack = useCallback(() => navigate('/'), [navigate]);

  if (validationLoading && validationItems === null) {
    return (
      <Container maxWidth="md" sx={{ py: 6 }}>
        <Box sx={{ textAlign: 'center' }}>
          <CircularProgress size={48} sx={{ mb: 2 }} />
          <Typography variant="body1" sx={{ color: 'text.secondary' }}>
            Validating experiments...
          </Typography>
        </Box>
      </Container>
    );
  }

  if (validationError || validExperiments.length < MINIMUM_COMPARISON_EXPERIMENTS) {
    return (
      <Container maxWidth="md" sx={{ py: 6 }}>
        {validationError ? (
          <Alert severity="error" action={
            <Button color="inherit" size="small" onClick={handleGoBack}>Go back</Button>
          }>
            {validationError}
          </Alert>
        ) : (
          <ComparisonValidationBanner
            invalidExperiments={invalidExperiments}
            validCount={validExperiments.length}
            onRemoveInvalid={handleRemoveInvalid}
            onGoBack={handleGoBack}
          />
        )}
      </Container>
    );
  }

  return (
    <ComparisonDatasetProvider
      experiments={validPairs}
      onEndpointError={handleEndpointError}
    >
      <ComparePageContent
        experimentIds={validPairs.map((item) => item.experiment_id)}
        tokens={validPairs.map((item) => item.token)}
        validExperiments={validExperiments}
        invalidExperiments={invalidExperiments}
        endpointIssue={endpointIssue}
        onEndpointError={handleEndpointError}
        onRemoveInvalid={handleRemoveInvalid}
        onGoBack={handleGoBack}
      />
    </ComparisonDatasetProvider>
  );
};

export default ComparePage;
