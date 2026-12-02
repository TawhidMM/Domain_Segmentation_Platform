import logging
import shutil
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, exists
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.storage_space import DatasetSpace, StagingSpace
from app.core.workspace import ExperimentWorkspace
from app.models import Annotation, Dataset, Experiment, Run, RunConfig

logger = logging.getLogger(__name__)


def _safe_rmtree(path) -> None:
    try:
        shutil.rmtree(path)
    except Exception as e:
        logger.error(f"Failed removing directory {path}: {e}")


def _safe_unlink(path) -> None:
    try:
        path.unlink()
    except Exception as e:
        logger.error(f"Failed removing file {path}: {e}")


def find_expired_runs(db: Session, expiration_limit: datetime) -> list:
    return (
        db.query(Run)
        .options(joinedload(Run.run_config))
        .join(RunConfig, Run.run_config_id == RunConfig.id)
        .filter(
            Run.finished_at.isnot(None),
            Run.finished_at <= expiration_limit,
        )
        .all()
    )


def delete_expired_runs(db: Session, expired_runs: list) -> int:
    deleted = 0
    for run in expired_runs:
        exp_id = run.run_config.experiment_id
        run_root = ExperimentWorkspace(str(exp_id)).run_root(str(run.id))

        if run_root.exists():
            logger.info(f"Wiping run output directory for run {run.id}")
            _safe_rmtree(run_root)

        logger.info(f"Deleting expired Run {run.id}")
        db.delete(run)
        deleted += 1

    db.flush()
    return deleted


def find_orphaned_experiments(db: Session, candidate_exp_ids: set) -> list:
    has_runs = exists().where(
        and_(
            Run.run_config_id == RunConfig.id,
            RunConfig.experiment_id == Experiment.id,
        )
    )

    return (
        db.query(Experiment)
        .filter(
            Experiment.id.in_(candidate_exp_ids),
            ~has_runs,
        )
        .all()
    )


def delete_orphaned_experiments(db: Session, orphaned_exps: list) -> set:
    referenced_ds_ids: set = set()

    for exp in orphaned_exps:
        for rc in exp.run_configs:
            referenced_ds_ids.add(rc.dataset_id)

        logger.info(f"Removing Experiment {exp.id} (no remaining runs)")

        workspace = ExperimentWorkspace(str(exp.id))
        if workspace.workspace_root.exists():
            logger.info(f"Wiping workspace directory for exp {exp.id}")
            _safe_rmtree(workspace.workspace_root)

        db.delete(exp)

    db.flush()
    return referenced_ds_ids


def find_orphaned_datasets(db: Session, candidate_ds_ids: set) -> list:
    has_connected_experiment = exists().where(
        and_(
            RunConfig.dataset_id == Dataset.dataset_id,
            RunConfig.experiment_id == Experiment.id,
        )
    )

    return (
        db.query(Dataset)
        .filter(
            Dataset.dataset_id.in_(candidate_ds_ids),
            ~has_connected_experiment,
        )
        .all()
    )


def delete_orphaned_datasets(db: Session, orphaned_datasets: list) -> int:
    deleted = 0

    for ds in orphaned_datasets:
        logger.info(
            f"Removing Dataset {ds.dataset_id} (no connected experiments)"
        )

        annotation = (
            db.query(Annotation)
            .filter(Annotation.dataset_id == ds.dataset_id)
            .first()
        )
        if annotation:
            space = DatasetSpace(str(ds.dataset_id))
            annotation_file = space.annotation_file_path(annotation.id)
            if annotation_file.exists():
                logger.info(
                    f"Removing annotation file for dataset {ds.dataset_id}"
                )
                _safe_unlink(annotation_file)

            db.delete(annotation)
            logger.info(f"Removed Annotation for dataset {ds.dataset_id}")

        space = DatasetSpace(str(ds.dataset_id))
        if space.internal_root.exists():
            logger.info(f"Wiping dataset directory for {ds.dataset_id}")
            _safe_rmtree(space.internal_root)

        db.delete(ds)
        deleted += 1

    return deleted


def purge_expired_runs(
    db: Session,
    expiration_limit: datetime
) -> dict:
    """
    Bottom-up purge based on Run.finished_at.

    Order (children → parents):
      1. Expired runs → remove run output dirs
      2. Experiments with zero remaining runs → remove workspace
      3. Datasets with zero connected experiments → remove annotation + dataset space

    Run status is ignored; only finished_at matters. Runs with NULL finished_at
    (QUEUED/RUNNING) are never deleted.
    """
    counts = {"runs": 0, "experiments": 0, "datasets": 0, "annotations": 0}

    expired_runs = find_expired_runs(db, expiration_limit)

    if not expired_runs:
        return counts

    logger.info(
        f"Found {len(expired_runs)} expired run(s) "
        f"(finished_at <= {expiration_limit})"
    )

    affected_exp_ids: set = set()
    affected_ds_ids: set = set()

    for run in expired_runs:
        affected_exp_ids.add(run.run_config.experiment_id)
        affected_ds_ids.add(run.run_config.dataset_id)

    counts["runs"] = delete_expired_runs(db, expired_runs)

    orphaned_exps = find_orphaned_experiments(db, affected_exp_ids)
    newly_referenced_ds_ids = delete_orphaned_experiments(db, orphaned_exps)
    affected_ds_ids.update(newly_referenced_ds_ids)
    counts["experiments"] = len(orphaned_exps)

    orphaned_datasets = find_orphaned_datasets(db, affected_ds_ids)
    counts["datasets"] = delete_orphaned_datasets(db, orphaned_datasets)

    return counts


def purge_old_staging_files(days_to_keep: int = 3) -> int:
    staging_base = StagingSpace.base_directory()

    if not staging_base.exists():
        logger.warning(f" Staging base directory does not exist: {staging_base}")
        return 0

    purged_count = 0
    now = time.time()
    max_age_seconds = days_to_keep * 24 * 60 * 60

    logger.info(f" Scanning filesystem at '{staging_base}' for orphaned folders older than {days_to_keep} days...")

    for stage_folder in staging_base.iterdir():
        if stage_folder.is_dir():

            folder_modified_time = stage_folder.stat().st_mtime
            age_seconds = now - folder_modified_time

            if age_seconds > max_age_seconds:
                try:
                    shutil.rmtree(stage_folder)
                    logger.info(
                        f"Disk Cleaned: Expired staging folder {stage_folder.name} (Age: {age_seconds / 86400:.1f} days)")
                    purged_count += 1
                except Exception as e:
                    logger.error(f"Failed to delete staging folder {stage_folder.name}: {str(e)}")

    return purged_count


def reconcile_orphan_tusd_uploads(db: Session, max_age_hours: int = 1) -> int:
    """
    Scan the uploads root for top-level directories that are not 'datasets' or
    'staged_results' — these are tusd's temporary upload dirs. If no matching
    Dataset row exists and the dir is older than max_age_hours, log it.
    """
    upload_base = settings.INTERNAL_UPLOAD_ROOT

    if not upload_base.exists():
        logger.warning(f" Uploads base directory does not exist: {upload_base}")
        return 0

    now = time.time()
    max_age_seconds = max_age_hours * 60 * 60
    reconciled_count = 0

    known_dirs = {"datasets", "staged_results"}

    for item in upload_base.iterdir():
        if not item.is_dir():
            continue
        if item.name in known_dirs:
            continue

        try:
            info_mtime = item.stat().st_mtime
            age_seconds = now - info_mtime

            if age_seconds < max_age_seconds:
                continue

            dataset_id = item.name

            existing = db.query(Dataset).filter(Dataset.dataset_id == dataset_id).first()
            if existing:
                continue

            logger.warning(
                f"Found orphaned tusd upload {dataset_id} (age: {age_seconds / 3600:.1f}h). "
                "No Dataset row exists. Manual intervention may be required."
            )

            reconciled_count += 1

        except Exception as e:
            logger.error(f"Failed to reconcile upload dir {item.name}: {e}")

    return reconciled_count


def run_cleanup(db: Session, expire_after_days: int = 15) -> None:
    limit_time = datetime.now(timezone.utc) - timedelta(days=expire_after_days)
    logger.info(" Triggering system-wide storage purge...")

    try:
        purged_staging_folders = purge_old_staging_files(expire_after_days)
        result = purge_expired_runs(db, limit_time)
        orphan_count = reconcile_orphan_tusd_uploads(db)

        db.commit()
        logger.info(
            f" Maintenance successful. "
            f"Purged {result['runs']} Runs, "
            f"{result['experiments']} Experiments, "
            f"{result['datasets']} Datasets, "
            f"{result['annotations']} Annotations, "
            f"{purged_staging_folders} Staging Folders. "
            f"Found {orphan_count} orphaned tusd uploads."
        )
    except Exception as e:
        db.rollback()
        logger.error(f" CRITICAL: Maintenance transaction failed and rolled back. Error: {str(e)}")
        raise e