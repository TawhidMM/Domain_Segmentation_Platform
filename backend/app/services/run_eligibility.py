from dataclasses import dataclass
from typing import Any, Callable, Generic, TypeVar


EligibleOutput = TypeVar("EligibleOutput")


class RunOutputMissing(Exception):
    pass


@dataclass(frozen=True)
class RunEligibility(Generic[EligibleOutput]):
    eligible_runs: list[EligibleOutput]
    excluded_runs: list[Any]
    non_terminal_runs: list[Any]
    missing_output_runs: list[Any]
    total_runs: int
    completed_runs: int
    failed_runs: int

    @property
    def comparable(self) -> bool:
        return not self.non_terminal_runs and bool(self.eligible_runs)

    @property
    def reason(self) -> str | None:
        if self.non_terminal_runs:
            return "in_progress"
        if self.eligible_runs:
            return None
        if self.completed_runs:
            return "data_expired"
        return "no_completed_runs"

    @property
    def used_runs(self) -> int:
        return len(self.eligible_runs)

    @property
    def dataset_n(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for item in self.eligible_runs:
            dataset_id = item.run_context.dataset_id
            counts[dataset_id] = counts.get(dataset_id, 0) + 1
        return counts


def get_eligible_runs(
    runs: list[Any],
    load_outputs: Callable[[Any], EligibleOutput],
    warn_missing_output: Callable[[Any], None],
) -> RunEligibility[EligibleOutput]:
    non_terminal_runs = [
        run for run in runs
        if getattr(run.status, "value", run.status) in ("queued", "running")
    ]
    eligible_runs = []
    excluded_runs = []
    missing_output_runs = []
    completed_runs = 0
    failed_runs = 0

    for run in runs:
        run_status = getattr(run.status, "value", run.status)
        if run_status in ("queued", "running"):
            continue
        if run_status == "failed":
            failed_runs += 1
            excluded_runs.append(run)
            continue
        if run_status != "completed":
            excluded_runs.append(run)
            continue

        completed_runs += 1
        if non_terminal_runs:
            excluded_runs.append(run)
            continue
        try:
            eligible_runs.append(load_outputs(run))
        except RunOutputMissing:
            warn_missing_output(run)
            excluded_runs.append(run)
            missing_output_runs.append(run)

    return RunEligibility(
        eligible_runs=eligible_runs,
        excluded_runs=excluded_runs,
        non_terminal_runs=non_terminal_runs,
        missing_output_runs=missing_output_runs,
        total_runs=len(runs),
        completed_runs=completed_runs,
        failed_runs=failed_runs,
    )
