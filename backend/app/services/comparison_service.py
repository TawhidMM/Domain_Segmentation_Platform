from collections import defaultdict

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.repositories import dataset_repository, experiment_repository, run_repository
from app.schemas.comparison import (
    ComparisonValidationItem,
    ComparisonValidationRequest,
    ComparisonValidationResponse,
    ComparisonDatasetsResponseItem,
    ComparisonDatasetToolItem,
    ComparisonDatasetsRequest,
    ComparisonDatasetsResponse,
)
from app.services.experiment_service import require_experiment_with_access
from app.services.run_service import (
    get_eligible_runs,
    load_run_outputs,
    require_comparable_runs,
    warn_missing_run_output,
)


def validate_experiments_for_comparison(
    db: Session,
    request: ComparisonValidationRequest,
) -> ComparisonValidationResponse:
    results = []

    for experiment_request in request.experiments:
        experiment = experiment_repository.get_experiment_by_id(
            db, experiment_request.experiment_id
        )
        if experiment is None:
            results.append(ComparisonValidationItem(
                id=experiment_request.experiment_id,
                comparable=False,
                reason="not_found",
            ))
            continue

        try:
            experiment = require_experiment_with_access(
                db,
                experiment_request.experiment_id,
                experiment_request.token,
            )
        except HTTPException as exc:
            if exc.status_code in (403, 404):
                results.append(ComparisonValidationItem(
                    id=experiment_request.experiment_id,
                    comparable=False,
                    reason="not_found",
                ))
                continue
            raise

        runs = run_repository.get_runs_by_experiment(
            db,
            experiment_request.experiment_id,
            include_experiment=True,
        )
        eligibility = get_eligible_runs(
            runs,
            lambda run: load_run_outputs(db, run),
            warn_missing_run_output,
        )
        results.append(ComparisonValidationItem(
            id=experiment.id,
            name=experiment.experiment_name,
            comparable=eligibility.comparable,
            reason=eligibility.reason,
            totalRuns=eligibility.total_runs,
            completedRuns=eligibility.completed_runs,
            failedRuns=eligibility.failed_runs,
            usedRuns=eligibility.used_runs,
        ))

    return ComparisonValidationResponse(experiments=results)


def discover_datasets_for_comparison(
    db: Session,
    request: ComparisonDatasetsRequest,
) -> ComparisonDatasetsResponse:

    dataset_tools: dict[str, dict[str, str]] = defaultdict(dict)

    for experiment_request in request.experiments:
        experiment = require_experiment_with_access(
            db,
            experiment_request.experiment_id,
            experiment_request.token,
        )

        runs = run_repository.get_runs_by_experiment(
            db,
            experiment_request.experiment_id,
            include_experiment=True,
        )
        eligibility = get_eligible_runs(
            runs,
            lambda run: load_run_outputs(db, run),
            warn_missing_run_output,
        )
        require_comparable_runs(eligibility, experiment_request.experiment_id)

        dataset_ids = eligibility.dataset_n.keys()

        for dataset_id in dataset_ids:
            dataset_tools[dataset_id][experiment.id] = experiment.experiment_name

    dataset_ids = sorted(dataset_tools.keys())
    dataset_entities = dataset_repository.get_datasets_by_ids(db, dataset_ids)
    dataset_name_map = {
        dataset.dataset_id: dataset.dataset_name for dataset in dataset_entities
    }

    datasets = [
        ComparisonDatasetsResponseItem(
            dataset_id=dataset_id,
            dataset_name=dataset_name_map.get(dataset_id),
            tools=[
                ComparisonDatasetToolItem(
                    experiment_id=experiment_id,
                    experiment_name=experiment_name,
                )
                for experiment_id, experiment_name in sorted(tools.items())
            ],
        )
        for dataset_id, tools in sorted(dataset_tools.items())
    ]

    return ComparisonDatasetsResponse(datasets=datasets)
