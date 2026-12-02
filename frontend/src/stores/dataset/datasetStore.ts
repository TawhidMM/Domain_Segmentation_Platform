import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { createDatasetActions, processUploadQueue } from './datasetActions';
import type { DatasetStore, DatasetStoreState } from './datasetTypes';
import { DatasetUploadStatus } from '@/types';

const STORAGE_KEY = 'dataset-store-v1';

const initialState: DatasetStoreState = {
  datasets: [],
  isQueueProcessing: false,
  uploadId: null,
};

export const useDatasetStore = create<DatasetStore>()(
  persist(
    (set, get) => {
      const actions = createDatasetActions(set, get);

      // Trigger queue processing whenever the queue changes
      const originalUploadDataset = actions.uploadDataset;
      const wrappedUploadDataset = (files: File[]) => {
        originalUploadDataset(files);
        setTimeout(() => {
          void processUploadQueue(get, set);
        }, 0);
      };

      const originalRetryUpload = actions.retryUpload;
      const wrappedRetryUpload = (queueItemId: string) => {
        originalRetryUpload(queueItemId);
        setTimeout(() => {
          void processUploadQueue(get, set);
        }, 0);
      };

      return {
        ...initialState,
        uploadDataset: wrappedUploadDataset,
        addFailedDataset: actions.addFailedDataset as DatasetStore['addFailedDataset'],
        retryUpload: wrappedRetryUpload,
        updateDatasetName: actions.updateDatasetName as DatasetStore['updateDatasetName'],
        removeUploadedDataset: actions.removeUploadedDataset as DatasetStore['removeUploadedDataset'],
        saveUploadedDataset: actions.saveUploadedDataset as DatasetStore['saveUploadedDataset'],
        updateUploadedDatasetName: actions.updateUploadedDatasetName as DatasetStore['updateUploadedDatasetName'],
        removeDatasetById: actions.removeDatasetById as DatasetStore['removeDatasetById'],
        validateDatasetsWithBackend: actions.validateDatasetsWithBackend as DatasetStore['validateDatasetsWithBackend'],
        resumeProcessingDatasets: actions.resumeProcessingDatasets as DatasetStore['resumeProcessingDatasets'],
        isDatasetReady: actions.isDatasetReady as DatasetStore['isDatasetReady'],
        resetDatasetState: actions.resetDatasetState as DatasetStore['resetDatasetState'],
        downloadSampleDatasets: actions.downloadSampleDatasets as DatasetStore['downloadSampleDatasets'],
      };
    },
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        uploadId: state.uploadId,
        datasets: state.datasets.filter(
          (d) => d.status === DatasetUploadStatus.SUCCESS || d.status === DatasetUploadStatus.PROCESSING
        ),
      }),
    }
  )
);