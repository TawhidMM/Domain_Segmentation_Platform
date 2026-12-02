import json
from pathlib import Path
from typing import Optional
from uuid import uuid4

from celery.result import AsyncResult
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.celery import celery_app
from app.core.database import get_db
from app.core.sample_datasets import SAMPLE_DATASETS
from app.core.storage_space import DatasetSpace
from app.core.workspace import RunContext
from app.dataset import get_data_reader
from app.exceptions.dataset_validation_exception import DatasetValidationError
from app.models.dataset import DatasetTechnology
from app.repositories.dataset_repository import get_valid_dataset_ids, get_dataset_by_id
from app.schemas.dataset import (
    DownloadPhase,
    DownloadProgressRequest,
    DownloadProgressResponse,
    SampleDownloadRequest,
    UpdateDatasetNameRequest,
    DataSetRequest,
    DataSetRequests,
    ValidateStructureRequest,
    ValidateStructureResponse,
)
from app.services import spatial_data_service
from app.services.dataset_service import create_dataset, delete_dataset, update_dataset_name
from app.services.run_service import require_run_with_access, build_run_context
from app.tasks.dataset_tasks import download_sample_dataset_task

router = APIRouter()


@router.get("/{dataset_id}/status")
async def get_dataset_status(
    dataset_id: str,
    db: Session = Depends(get_db)
):
    dataset = get_dataset_by_id(db, dataset_id)

    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset not found.")

    return {
        "dataset_id": dataset.dataset_id,
        "status": dataset.status.value,
        "error": dataset.error_message,
    }


@router.post("/validate-structure", response_model=ValidateStructureResponse)
async def validate_structure(
    request: ValidateStructureRequest,
) -> ValidateStructureResponse:
   
    try:
        technology = DatasetTechnology(request.technology)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Unsupported technology: {request.technology}")

    dataset_reader = get_data_reader(technology, Path("/tmp"))
    errors = dataset_reader.validate_entry_names(request.entry_names)

    return ValidateStructureResponse(valid=len(errors) == 0, errors=errors)


@router.post("/download-progress", response_model=DownloadProgressResponse)
async def get_download_progress(
    request: DownloadProgressRequest,
):
    result = AsyncResult(request.task_id, app=celery_app)

    if result.state == "PROGRESS":
        meta = result.result or {}
        return DownloadProgressResponse(
            dataset_id=request.dataset_id,
            phase=DownloadPhase.DOWNLOADING,
            percent=meta.get("percent"),
            downloaded_bytes=meta.get("downloaded_bytes"),
            total_bytes=meta.get("total_bytes"),
        )

    if result.state == "PENDING":
        return DownloadProgressResponse(dataset_id=request.dataset_id, phase=DownloadPhase.PENDING)

    if result.state == "FAILURE":
        return DownloadProgressResponse(
            dataset_id=request.dataset_id,
            phase=DownloadPhase.FAILED,
            error=str(result.result),
        )

    return DownloadProgressResponse(dataset_id=request.dataset_id, phase=DownloadPhase.HANDED_OFF)


@router.patch("/{dataset_id}/name")
def update_name(
    dataset_id: str,
    request: UpdateDatasetNameRequest,
    db: Session = Depends(get_db)
):
    dataset = update_dataset_name(db, dataset_id, request.dataset_name)
    return {"dataset_id": dataset.dataset_id, "dataset_name": dataset.dataset_name}


def _stored_coordinate_space(run_context: RunContext) -> Optional[str]:
    result_path = run_context.result_file
    if not result_path.exists():
        return None
    try:
        result = json.loads(result_path.read_text())
        return result.get("coordinate_space")
    except (json.JSONDecodeError, OSError):
        return None


@router.get("/{run_id}/histology", responses={200: {"content": {"image/png": {}}}})
def get_histology(
    run_id: str,
    token: str = Query(...),
    space: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    run = require_run_with_access(db, run_id, token)
    run_context = build_run_context(db, run)

    dataset_dir = run_context.dataset_path
    dataset_reader = get_data_reader(run_context.technology, dataset_dir)

    # Resolve the coordinate space: explicit query param > stored coordinate_space > default
    if space is None:
        space = _stored_coordinate_space(run_context) or dataset_reader.default_display_space

    try:
        image_path, _ = dataset_reader.get_histology_image_path(space)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if image_path is None:
        raise HTTPException(
            status_code=404,
            detail="No histology image available"
        )

    # Return image with caching headers
    return FileResponse(
        path=image_path,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "Content-Type": "image/png"
        }
    )


@router.delete("/delete", status_code=status.HTTP_204_NO_CONTENT)
def delete(
    request: DataSetRequest,
    db: Session = Depends(get_db)
):

    delete_dataset(db, request.dataset_id)


@router.post("/spatial-data")
def get_spatial_data(
    dataset_request: DataSetRequest,
    http_request: Request
):
    return spatial_data_service.build_spatial_data_response_from_dataset(
        dataset_id=dataset_request.dataset_id,
        http_request=http_request,
    )


@router.post("/check-existence")
async def get_valid_datasets(
    dataset_requests: DataSetRequests,
    db: Session = Depends(get_db)
):
    valid_dataset_ids = get_valid_dataset_ids(db, dataset_requests.dataset_ids)

    return {"validIds": valid_dataset_ids}


@router.post("/download-samples", status_code=status.HTTP_202_ACCEPTED)
async def download_sample_datasets(
    request: SampleDownloadRequest,
    db: Session = Depends(get_db)
):
    samples = SAMPLE_DATASETS.get(request.technology, [])

    results = []
    for sample in samples:
        dataset_id = str(uuid4())

        create_dataset(
            db,
            upload_id=dataset_id,
            zip_path=str(DatasetSpace(dataset_id).zip_path),
            dataset_name=sample["name"],
            technology=request.technology,
        )

        task = download_sample_dataset_task.delay(
            dataset_id=dataset_id,
            url=sample["url"],
            dataset_name=sample["name"],
        )

        results.append({
            "dataset_id": dataset_id,
            "dataset_name": sample["name"],
            "status": "processing",
            "task_id": task.id,
        })

    return {"downloads": results}