from dataclasses import dataclass
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


# ── Unified event schema used by all /comparison/* endpoints ──────────────

class ExperimentRequestItem(BaseModel):
    experiment_id: str
    token: str


class ComparisonRequest(BaseModel):
    dataset_id: str
    experiments: List[ExperimentRequestItem] = Field(min_length=1)


class ComparisonMetricsRequest(BaseModel):
    experiments: List[ExperimentRequestItem] = Field(min_length=1)


class ExperimentMetricsRequest(BaseModel):
    experiment_id: str
    token: str


# ── /comparison/datasets specific models ────────────────────────────────────

class ComparisonDatasetsRequest(BaseModel):
    experiments: List[ExperimentRequestItem] = Field(min_length=1)


class ComparisonDatasetToolItem(BaseModel):
    experiment_id: str
    experiment_name: str


class ComparisonDatasetsResponseItem(BaseModel):
    dataset_id: str
    dataset_name: str
    tools: List[ComparisonDatasetToolItem]


class ComparisonDatasetsResponse(BaseModel):
    datasets: List[ComparisonDatasetsResponseItem]


class ComparisonValidationRequest(BaseModel):
    experiments: List[ExperimentRequestItem] = Field(min_length=1)


class ComparisonValidationItem(BaseModel):
    id: str
    name: Optional[str] = None
    comparable: bool
    reason: Optional[Literal["in_progress", "no_completed_runs", "not_found", "data_expired"]] = None
    totalRuns: int = 0
    completedRuns: int = 0
    failedRuns: int = 0
    usedRuns: int = 0


class ComparisonValidationResponse(BaseModel):
    experiments: List[ComparisonValidationItem]


# ── Internal context object (service layer only) ─────────────────────────────

@dataclass(frozen=True)
class ExperimentContext:
    experiment_id: str
    dataset_id: str
    token: Optional[str] = None
