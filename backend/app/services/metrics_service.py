from collections import defaultdict
from math import isfinite
from typing import Any, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.metrics_schema import METRICS
from app.models.run import Run
from app.schemas.comparison import ComparisonMetricsRequest, ExperimentMetricsRequest
from app.schemas.experiment import DomainComparisonItem
from app.services.experiment_service import require_experiment_with_access
from app.services.run_service import (
    get_eligible_runs,
    get_runs_for_experiment,
    load_run_outputs,
    require_comparable_runs,
    warn_missing_run_output,
)

METRIC_KEYS = list(METRICS.keys())


def _apply_metric_direction(
    metrics: dict
) -> dict[str, float]:

    for metric_key in METRIC_KEYS:
        direction = METRICS[metric_key].get("direction")

        if direction == "lower":
            metrics[metric_key] = -metrics[metric_key]

    return metrics


def calculate_composite_score(
    metrics: Dict[str, float]
) -> Dict[str, float]:

    scored_metrics = metrics.copy()

    scored_metrics = _apply_metric_direction(scored_metrics)

    scored_metrics["composite_score"] = sum(scored_metrics[key] for key in METRIC_KEYS)

    return scored_metrics


def _collect_metrics_from_runs(
    runs: List[Run],
    eligibility,
) -> List[Dict[str, Any]]:

    requested_run_ids = {run.id for run in runs}
    return [
        {
            "run_id": item.run.id,
            "dataset_id": item.run_context.dataset_id,
            "seed": item.run.seed,
            "run_context": item.run_context,
            "metrics": dict(item.metrics),
        }
        for item in eligibility.eligible_runs
        if item.run.id in requested_run_ids
    ]


def _aggregate_metrics_by_dataset(runs: list[dict]) -> dict[str, dict]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for run in runs:
        grouped[run["dataset_id"]].append(run["metrics"])

    aggregates = {}
    for dataset_id, metric_runs in grouped.items():
        metrics = {}
        for metric_key in METRIC_KEYS:
            values = [
                value
                for run_metrics in metric_runs
                if isinstance((value := run_metrics.get(metric_key)), (int, float))
                and isfinite(value)
            ]
            if values:
                metrics[metric_key] = sum(values) / len(values)
        aggregates[dataset_id] = {
            "n": len(metric_runs),
            "metrics": metrics,
        }
    return aggregates


def collect_experiment_metrics(
    db: Session,
    request: ComparisonMetricsRequest
) -> Dict[str, Dict[str, Any]]:

    result = {}
    for experiment in request.experiments:

        result[experiment.experiment_id] = get_experiment_run_metrics(
            db,
            ExperimentMetricsRequest(
                experiment_id=experiment.experiment_id,
                token=experiment.token
            )
        )

    return result


def select_best_run_for_experiment(
    db: Session,
    request: DomainComparisonItem,
):
    require_experiment_with_access(db, request.experiment_id, request.token)

    runs = get_runs_for_experiment(
        db,
        request.experiment_id,
        include_experiment=True,
    )
    eligibility = get_eligible_runs(
        runs,
        lambda run: load_run_outputs(db, run),
        warn_missing_run_output,
    )
    require_comparable_runs(eligibility, request.experiment_id)

    dataset_runs = [
        item.run for item in eligibility.eligible_runs
        if item.run_context.dataset_id == request.dataset_id
    ]
    candidate_runs_metrics = _collect_metrics_from_runs(dataset_runs, eligibility)
    if not candidate_runs_metrics:
        raise HTTPException(
            status_code=404,
            detail={
                "experiment_id": request.experiment_id,
                "reason": "data_expired",
                "message": f"No eligible runs for dataset {request.dataset_id}",
            },
        )

    for run in candidate_runs_metrics:
        run["metrics"] = calculate_composite_score(run["metrics"])

    best = max(candidate_runs_metrics, key=_get_composite_score)

    selected = next(
        item for item in eligibility.eligible_runs if item.run.id == best["run_id"]
    )
    return selected


def _get_composite_score(
    run: dict[str, Any]
) -> float:

    return run["metrics"]["composite_score"]


def get_experiment_run_metrics(
    db: Session,
    request: ExperimentMetricsRequest
) -> dict:

    experiment = require_experiment_with_access(db, request.experiment_id, request.token)

    runs = get_runs_for_experiment(
        db,
        request.experiment_id,
        include_experiment=True,
    )
    eligibility = get_eligible_runs(
        runs,
        lambda run: load_run_outputs(db, run),
        warn_missing_run_output,
    )
    require_comparable_runs(eligibility, request.experiment_id)
    run_metrics = _collect_metrics_from_runs(runs, eligibility)

    for run in run_metrics:
        run.pop("run_context")

    return {
        "experiment_id": request.experiment_id,
        "experiment_name": experiment.experiment_name,
        "runs": run_metrics,
        "totalRuns": eligibility.total_runs,
        "completedRuns": eligibility.completed_runs,
        "failedRuns": eligibility.failed_runs,
        "usedRuns": eligibility.used_runs,
        "comparable": eligibility.comparable,
        "datasetN": eligibility.dataset_n,
        "datasetMetrics": _aggregate_metrics_by_dataset(run_metrics),
    }