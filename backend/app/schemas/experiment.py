from pydantic import BaseModel, Field
from typing import Literal, Optional, List
from datetime import datetime

from app.schemas.dataset import DatasetConfigRequest


class ResultSubmitResponse(BaseModel):
    experiment_id: str
    access_token: str
    status: str


class DatasetRunMapping(BaseModel):
    dataset_id: str
    run_ids: List[str]

    class Config:
        from_attributes = True


class ExperimentSubmitResponse(BaseModel):
    experiment_id: str
    access_token: str
    status: str
    runs_by_dataset: List[DatasetRunMapping]


class ExperimentSubmitRequest(BaseModel):
    dataset_configs: List[DatasetConfigRequest] = Field(min_length=1)
    tool_id: str = Field(..., description="Registry key identifying the tool (e.g., 'scribbledom', 'staig', 'deepst')")
    experiment_name: str = Field(..., min_length=1, max_length=255, description="Human-readable experiment name")
    seed_list: List[int] = Field(min_length=1)

class ImportResultsDatasetRequest(BaseModel):
    dataset_id: str
    stage_id: str

class ImportResultRequest(BaseModel):
    results: List[ImportResultsDatasetRequest] = Field(min_length=1)
    experiment_name: str = Field(..., min_length=1, max_length=255, description="Human-readable experiment name")

class RunStatusResponse(BaseModel):
    run_id: str
    status: str
    seed: int
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    error_message: Optional[str] = None

    class Config:
        from_attributes = True


class RunLogsRequest(BaseModel):
    token: str = Field(..., min_length=1)
    stream: Literal["stdout", "stderr"] = "stderr"
    lines: int = Field(default=1500, ge=1, le=2000)


class RunLogsResponse(BaseModel):
    run_id: str
    status: str
    stream: Literal["stdout", "stderr"]
    lines: List[str]


class DatasetWithRunsResponse(BaseModel):
    dataset_id: str
    dataset_name: str
    runs: List[RunStatusResponse]

    class Config:
        from_attributes = True


class ExperimentStatusResponse(BaseModel):
    experiment_id: str
    experiment_name: str
    experiment_status: str
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    totalRuns: int = 0
    completedRuns: int = 0
    failedRuns: int = 0
    usedRuns: int = 0
    comparable: bool = False
    comparableReason: Optional[str] = None
    datasets: List[DatasetWithRunsResponse]

    class Config:
        from_attributes = True


class ExperimentRequest(BaseModel):
    experiment_id: str
    token: str


class ExperimentExistenceRequest(BaseModel):
    experiments: List[ExperimentRequest] = Field(min_length=1)


class ConsensusRequest(BaseModel):
    experiments: List[ExperimentRequest]


class DomainComparisonItem(BaseModel):
    experiment_id: str
    dataset_id: str
    token: str


class DomainComparisonRequest(BaseModel):
    experiments: List[DomainComparisonItem]



class SpotData(BaseModel):
    barcode: str
    x: float
    y: float
    domain: int


class DomainData(BaseModel):
    domain_id: int
    color: str


class PredictionResult(BaseModel):
    runId: str
    experimentName: str
    spots: List[SpotData]
    domains: List[DomainData]
    has_histology: bool = False


class PredictionMetrics(BaseModel):
    silhouette: float
    davies_bouldin: float
    calinski_harabasz: float
    morans_I: float
    gearys_C: float


class BestRunResponse(BaseModel):
    run_id: str
    result: PredictionResult
    metrics: PredictionMetrics
