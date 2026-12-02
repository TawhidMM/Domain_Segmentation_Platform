import csv
import json
from functools import cached_property
from pathlib import Path
from typing import Iterable, Iterator, Optional, Sequence

import h5py
from PIL import Image

from app.dataset.spatial_dataset import SpatialDataReader
from app.exceptions.dataset_validation_exception import DatasetValidationError
from app.utils.csv_utils import has_header_row


class VisiumDataReader(SpatialDataReader):
    SPATIAL_DIR = "spatial"
    SCALE_FACTORS_FILE = "scalefactors_json.json"
    POSITIONS_FILES = ("tissue_positions.csv", "tissue_positions_list.csv")
    IMAGE_FILES = ("tissue_hires_image.png", "tissue_lowres_image.png")
    FULLRES_IMAGE_FILES = ("tissue_fullres_image.tif", "tissue_full_image.tif")
    MATRIX_FILES = ("filtered_feature_bc_matrix.h5", "raw_feature_bc_matrix.h5")

    REQUIRED_SCALE_KEYS = frozenset(
        {
            "tissue_hires_scalef",
            "tissue_lowres_scalef",
            "spot_diameter_fullres",
            "fiducial_diameter_fullres",
        }
    )
    POSITIONS_COLUMNS = 6
    MAX_ERROR_SAMPLES = 5

    # Archive junk that must be ignored by BOTH the name rules and the filesystem lookups.
    IGNORED_ROOTS = ("__MACOSX",)
    IGNORED_FILENAMES = (".DS_Store",)

    display_spaces = ("fullres", "hires", "lowres")
    default_display_space = "hires"

    # ------------------------------------------------------------------
    # 1. Layout rules: the ONLY place that defines what a valid layout is.
    #    Works on a list of relative paths, so it can be fed from:
    #      - the pre-upload API (names sent by the browser)
    #      - zipfile.ZipFile(...).namelist()
    #      - the extracted directory (validate_layout below)
    # ------------------------------------------------------------------

    @classmethod
    def validate_entry_names(cls, entry_names: Iterable[str]) -> list[str]:
        entries = cls._normalize_entry_names(entry_names)
        base = cls._find_spatial_base(entries)

        errors: list[str] = []
        errors.extend(cls._check_safe_paths(entries))
        errors.extend(cls._check_matrix(entries, base or ""))
        if base is None:
            errors.append(f"Missing directory: {cls.SPATIAL_DIR}/")
        else:
            errors.extend(cls._check_spatial_contents(entries, base))
        return errors

    @classmethod
    def _is_ignored(cls, parts: Sequence[str]) -> bool:
        return bool(parts) and (
            parts[0] in cls.IGNORED_ROOTS or parts[-1] in cls.IGNORED_FILENAMES
        )

    @classmethod
    def _normalize_entry_names(cls, entry_names: Iterable[str]) -> set[str]:
        entries: set[str] = set()
        for raw in entry_names:
            name = raw.replace("\\", "/").removeprefix("./").lstrip("/")
            if name and not cls._is_ignored(name.split("/")):
                entries.add(name)
        return entries

    @classmethod
    def _find_spatial_base(cls, entries: set[str]) -> Optional[str]:
        """Prefix that contains spatial/ ('' = archive root, None = not found).

        When several spatial/ folders exist, the shallowest wins (ties broken
        alphabetically), so the choice is deterministic.
        """
        candidates: list[tuple[str, ...]] = []
        for name in entries:
            parts = name.split("/")
            if cls.SPATIAL_DIR in parts[:-1]:
                candidates.append(tuple(parts[: parts.index(cls.SPATIAL_DIR)]))
        if not candidates:
            return None
        best = min(candidates, key=lambda c: (len(c), c))
        return "/".join(best)

    @classmethod
    def _check_safe_paths(cls, entries: set[str]) -> list[str]:
        unsafe = sorted(n for n in entries if ".." in n.split("/"))
        return [f"Archive contains unsafe paths (e.g. '{unsafe[0]}')."] if unsafe else []

    @classmethod
    def _check_matrix(cls, entries: set[str], base: str) -> list[str]:
        if any(cls._at(base, m) in entries for m in cls.MATRIX_FILES):
            return []
        return [f"Missing feature matrix (expected one of: {', '.join(cls.MATRIX_FILES)})."]

    @classmethod
    def _check_spatial_contents(cls, entries: set[str], base: str) -> list[str]:
        errors: list[str] = []
        spatial = cls._at(base, cls.SPATIAL_DIR)

        if cls._at(spatial, cls.SCALE_FACTORS_FILE) not in entries:
            errors.append(f"Missing file: {cls.SPATIAL_DIR}/{cls.SCALE_FACTORS_FILE}")

        if not any(cls._at(spatial, p) in entries for p in cls.POSITIONS_FILES):
            errors.append(
                f"Missing positions file in {cls.SPATIAL_DIR}/ "
                f"(expected one of: {', '.join(cls.POSITIONS_FILES)})."
            )

        for img in cls.IMAGE_FILES:
            if cls._at(spatial, img) not in entries:
                errors.append(f"Missing file: {cls.SPATIAL_DIR}/{img}")

        return errors

    @staticmethod
    def _at(prefix: str, filename: str) -> str:
        return f"{prefix}/{filename}" if prefix else filename

    # ------------------------------------------------------------------
    # 2. File discovery on disk (same rules as above, resolved once)
    # ------------------------------------------------------------------

    @cached_property
    def _spatial_dir(self) -> Path:
        candidates = []
        for path in self.dataset_dir.rglob(self.SPATIAL_DIR):
            parts = path.relative_to(self.dataset_dir).parts
            if path.is_dir() and not self._is_ignored(parts):
                candidates.append((len(parts), parts, path))
        if not candidates:
            raise FileNotFoundError("No spatial directory found")
        return min(candidates)[2]

    @cached_property
    def _matrix_file(self) -> Path:
        # Matrix sits next to spatial/ (works for archive root and wrapper folders).
        return self._first_existing(self._spatial_dir.parent, self.MATRIX_FILES, "feature matrix")

    @cached_property
    def _coordinates_file(self) -> Path:
        return self._first_existing(self._spatial_dir, self.POSITIONS_FILES, "tissue positions file")

    @cached_property
    def _scale_factors(self) -> dict:
        scale_file = self._spatial_dir / self.SCALE_FACTORS_FILE
        try:
            with scale_file.open("r", encoding="utf-8-sig") as f:
                data = json.load(f)
        except (json.JSONDecodeError, UnicodeDecodeError, OSError) as exc:
            raise DatasetValidationError(
                f"{self.SCALE_FACTORS_FILE} is not valid JSON: {exc}"
            ) from exc
        if not isinstance(data, dict):
            raise DatasetValidationError(f"{self.SCALE_FACTORS_FILE} must contain a JSON object.")
        return data

    @staticmethod
    def _first_existing(directory: Path, names: Sequence[str], label: str) -> Path:
        for name in names:
            candidate = directory / name
            if candidate.is_file():
                return candidate
        raise FileNotFoundError(f"No {label} found in {directory} (expected one of: {', '.join(names)})")

    # ------------------------------------------------------------------
    # 3. Validation pipeline
    # ------------------------------------------------------------------

    def validate(self) -> None:
        self.validate_layout()
        self._validate_content()

    def validate_layout(self) -> None:
        """Filesystem adapter: builds the path list and delegates to validate_entry_names."""
        entries = (
            p.relative_to(self.dataset_dir).as_posix()
            for p in self.dataset_dir.rglob("*")
            if p.is_file()
        )
        errors = self.validate_entry_names(entries)
        if errors:
            raise DatasetValidationError(" ".join(errors))

    def _validate_content(self) -> None:
        # Each file is read exactly once; results are passed to the alignment check.
        self._validate_scalefactors()
        position_barcodes = self._validate_positions()
        matrix_barcodes = self._read_matrix_barcodes()
        self._validate_images()
        self._validate_barcode_alignment(position_barcodes, matrix_barcodes)

    def _validate_scalefactors(self) -> None:
        missing = self.REQUIRED_SCALE_KEYS - set(self._scale_factors)
        if missing:
            raise DatasetValidationError(
                f"{self.SCALE_FACTORS_FILE} missing keys: {', '.join(sorted(missing))}"
            )

    def _validate_positions(self) -> set[str]:
        """Validate tissue positions and return all barcodes found in it."""
        barcodes: set[str] = set()
        error_samples: list[str] = []
        total_rows = 0
        in_tissue_count = 0

        try:
            for line_num, row in self._iter_position_rows():
                total_rows += 1
                error = self._position_row_error(row, line_num)
                if error:
                    error_samples.append(error)
                    if len(error_samples) >= self.MAX_ERROR_SAMPLES:
                        break
                    continue
                barcodes.add(self._clean_barcode(row[0]))
                if int(row[1].strip()) == 1:
                    in_tissue_count += 1
        except (csv.Error, UnicodeDecodeError, OSError) as exc:
            raise DatasetValidationError(
                f"File '{self._coordinates_file.name}' is not readable CSV: {exc}"
            ) from exc

        if error_samples:
            raise DatasetValidationError(
                f"tissue_positions file contains malformed data rows: {'; '.join(error_samples)}"
            )
        if total_rows == 0:
            raise DatasetValidationError(
                f"File '{self._coordinates_file.name}' is empty or has no data rows."
            )
        if in_tissue_count == 0:
            raise DatasetValidationError(
                "tissue_positions file has 0 spots flagged as in_tissue (in_tissue = 1). "
                "Dataset contains no biological tissue data."
            )
        return barcodes

    def _iter_position_rows(self) -> Iterator[tuple[int, list[str]]]:
        """Yield (line_number, row) for each non-blank data row, skipping the header."""
        with self._coordinates_file.open(newline="", encoding="utf-8-sig") as f:
            reader = csv.reader(f)
            first_row = next(reader, None)
            if first_row is None:
                return
            if first_row and not has_header_row(first_row):
                yield 1, first_row
            for line_num, row in enumerate(reader, start=2):
                if row:
                    yield line_num, row

    @classmethod
    def _position_row_error(cls, row: list[str], line_num: int) -> Optional[str]:
        """Return an error message for a malformed row, or None if the row is valid."""
        if len(row) != cls.POSITIONS_COLUMNS:
            return f"Line {line_num}: expected {cls.POSITIONS_COLUMNS} columns, got {len(row)}"
        if not cls._clean_barcode(row[0]):
            return f"Line {line_num}: empty barcode"
        try:
            in_tissue = int(row[1].strip())
        except ValueError:
            return f"Line {line_num}: invalid in_tissue value '{row[1]}'"
        if in_tissue not in (0, 1):
            return f"Line {line_num}: in_tissue must be 0 or 1"
        try:
            for value in row[2:]:
                float(value.strip())
        except ValueError:
            return f"Line {line_num}: non-numeric coordinate value"
        return None

    @staticmethod
    def _clean_barcode(value: str) -> str:
        return value.strip().strip('"')

    def _read_matrix_barcodes(self) -> list[str]:
        try:
            with h5py.File(self._matrix_file, "r") as h5f:
                dataset = h5f.get("matrix/barcodes")
                raw = None if dataset is None else dataset[:]
        except (OSError, ValueError, KeyError) as exc:
            raise DatasetValidationError(f"File is not a valid HDF5 matrix: {exc}") from exc

        if raw is None:
            raise DatasetValidationError("Matrix file does not contain 'matrix/barcodes' dataset.")

        barcodes = [self._clean_barcode(b.decode("utf-8") if isinstance(b, bytes) else str(b)) for b in raw]
        if not barcodes:
            raise DatasetValidationError("Matrix file contains no barcodes.")
        return barcodes

    def _validate_images(self) -> None:
        for name in self.IMAGE_FILES:
            try:
                with Image.open(self._spatial_dir / name) as img:
                    img.verify()
            except (Image.DecompressionBombError, OSError, ValueError) as exc:
                raise DatasetValidationError(
                    f"Image {name} is corrupted or not a valid image: {exc}"
                ) from exc

    @staticmethod
    def _validate_barcode_alignment(position_barcodes: set[str], matrix_barcodes: list[str]) -> None:
        missing = [bc for bc in matrix_barcodes if bc not in position_barcodes]
        if missing:
            raise DatasetValidationError(
                "Matrix contains barcodes not found in tissue_positions file. "
                f"Missing count: {len(missing)}."
            )

    # ------------------------------------------------------------------
    # 4. Reading API
    # ------------------------------------------------------------------

    def read_coordinates(self) -> dict[str, tuple[float, float]]:
        coord_map: dict[str, tuple[float, float]] = {}
        for _, row in self._iter_position_rows():
            self._process_coordinates_row(row, coord_map)
        return coord_map

    @staticmethod
    def _process_coordinates_row(row: list[str], coord_map: dict) -> None:
        if len(row) < 6:
            return
        if str(row[1]).strip() == "0":
            return
        barcode = row[0].strip()
        pxl_col = float(row[5])
        pxl_row = float(row[4])
        coord_map[barcode] = (pxl_col, pxl_row)

    def read_display_coordinates(
        self, space: Optional[str] = None
    ) -> dict[str, tuple[float, float]]:
        space = self._check_space(space)
        raw = self.read_coordinates()

        if space == "fullres":
            return raw

        scale_factor = float(self._scale_factors[f"tissue_{space}_scalef"])
        return {
            barcode: (x * scale_factor, y * scale_factor)
            for barcode, (x, y) in raw.items()
        }

    def get_histology_image_path(
        self, space: Optional[str] = None
    ) -> tuple[Optional[Path], Optional[str]]:
        space = self._check_space(space)

        if space == "fullres":
            for name in self.FULLRES_IMAGE_FILES:
                image_file = self._spatial_dir / name
                if image_file.exists():
                    return image_file, "fullres"
            return None, None

        name = f"tissue_{space}_image.png"
        image_file = self._spatial_dir / name
        if image_file.exists():
            return image_file, space
        return None, None