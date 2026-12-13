"""Which processes do the Digest and text-analysis launchers own on this shard?"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal
from uuid import UUID

from pydantic import Field, TypeAdapter

from idhazh import completed_writes
from idhazh.atomic_write import write_atomic
from idhazh.contracts.base import Model
from idhazh.contracts.model_server_pin import ModelServerPin
from idhazh.contracts.task_performance import MAX_TASK_PROCESSES, TaskProcessReading
from idhazh.telemetry.host import process_start_ticks

if TYPE_CHECKING:
    from idhazh.telemetry.machine_api import MachineApi, ProfileIdentity

# These are private launch messages, not Task Performance rows.
_JOURNAL_BYTES = MAX_TASK_PROCESSES * 256
_MACHINE_PINS_ENV = "IDHAZH_MACHINE_PROCESS_PINS"
_TEXT_DIR_ENV = "IDHAZH_TEXT_ANALYSIS_PROCESS_DIR"
SHARD_MEMORY_CONTROL = Path("backend") / "var" / "shard-memory"
SHARD_MEMORY_PIN = SHARD_MEMORY_CONTROL / "process.json"


class Pin(Model):
    pid: Annotated[int, Field(strict=True, gt=0)]
    start_ticks: Annotated[str, Field(pattern=r"^(?:0|[1-9]\d*)$", max_length=20)]


class _MachinePins(Model):
    machine_api: Pin | None
    command_supervisor: Pin | None


class _Owned(Model):
    role: str
    slot: Annotated[int, Field(strict=True, ge=0, lt=MAX_TASK_PROCESSES)] = 0
    pin: Pin | None


class _TextOwned(_Owned):
    role: Literal["text-analysis-api", "text-analysis-resource-tracker", "text-analysis-worker"]


_TEXT_ENTRY = TypeAdapter(_TextOwned)
_READINGS = TypeAdapter(list[TaskProcessReading])
_OPTIONAL_PIN: TypeAdapter[Pin | None] = TypeAdapter(Pin | None)


def capture_process_pin(pid: int) -> Pin | None:
    ticks = process_start_ticks(pid)
    return None if ticks is None else Pin(pid=pid, start_ticks=str(ticks))


def _text_directory() -> Path | None:
    name = os.environ.get(_TEXT_DIR_ENV, "")
    temp = os.environ.get("RUNNER_TEMP")
    if temp and re.fullmatch(r"idhazh-text-analysis\.[A-Za-z0-9]+", name):
        return Path(temp) / name
    return None


class DigestWorkProcesses:
    """Keep process evidence without changing the business window or outcome."""

    def __init__(self, client: MachineApi, repo: Path) -> None:
        self.client = client
        self.repo = repo
        self.text_directory = _text_directory()
        self.model_expected = False
        self.label: TaskProcessReading | None = None
        self.initial: list[_Owned] = []
        self.incomplete = False

    def _warn(self, operation: str, error: Exception) -> None:
        from idhazh.telemetry.machine_api import unavailable

        self.incomplete = True
        unavailable("work", operation, error)

    def _text_pins(self) -> list[_Owned]:
        directory = self.text_directory
        if directory is None:
            return []
        try:
            with (directory / "pins.jsonl").open("rb") as source:
                # The last byte tells us if a bounded set was exceeded.
                data = source.read(_JOURNAL_BYTES + 1)
            lines = data[:_JOURNAL_BYTES].splitlines()
            if len(data) > _JOURNAL_BYTES or len(lines) > MAX_TASK_PROCESSES:
                self._warn("text-analysis process inventory overflow", ValueError())
                lines = lines[:MAX_TASK_PROCESSES]
            return [_TEXT_ENTRY.validate_json(line) for line in lines]
        except (OSError, ValueError) as error:
            self._warn("text-analysis process pins", error)
            return [_Owned(role="text-analysis-api", pin=None)]

    def opening(self, target: Pin | None) -> dict[str, object]:
        try:
            machine = _MachinePins.model_validate_json(os.environ[_MACHINE_PINS_ENV])
        except (KeyError, ValueError) as error:
            self._warn("machine process pins", error)
            machine = _MachinePins(machine_api=None, command_supervisor=None)
        roles = [
            _Owned(role="digest-worker", pin=target),
            _Owned(role="machine-api", pin=machine.machine_api),
            _Owned(role="command-supervisor", pin=machine.command_supervisor),
        ]
        if self.model_expected:
            pin = None
            try:
                launched = ModelServerPin.read(self.repo / "llama-server.pin.json")
                pin = Pin(pid=launched.pid, start_ticks=str(launched.start_ticks))
            except (OSError, ValueError) as error:
                self._warn("model-server launch pin", error)
            roles.append(_Owned(role="model-server", pin=pin))
        diagnostic = self.repo / SHARD_MEMORY_PIN
        if diagnostic.is_file():
            pin = None
            try:
                with diagnostic.open("rb") as source:
                    pin = _OPTIONAL_PIN.validate_json(source.read(_JOURNAL_BYTES + 1))
            except (OSError, ValueError) as error:
                self._warn("shard-memory sampler launch pin", error)
            roles.append(_Owned(role="shard-memory-probe", pin=pin))
        pins: set[tuple[int, str]] = set()
        slots: set[tuple[str, int]] = set()
        for entry in (*roles, *self._text_pins()):
            key = (entry.role, entry.slot)
            if key in slots:
                self._warn("duplicate process slot", ValueError())
                continue
            slots.add(key)
            if entry.pin is not None:
                pin_key = (entry.pin.pid, entry.pin.start_ticks)
                if pin_key in pins:
                    self._warn("duplicate process pin", ValueError())
                    entry = entry.model_copy(update={"pin": None})
                pins.add(pin_key)
            if len(self.initial) == MAX_TASK_PROCESSES:
                self._warn("process inventory overflow", ValueError())
                break
            self.initial.append(entry)
        return {
            "processes": [entry.model_dump(mode="json") for entry in self.initial],
            "incomplete": self.incomplete,
            **({"accept_late": True} if self.text_directory is not None else {}),
        }

    @contextmanager
    def register_workers(self, handle: UUID | None) -> Iterator[None]:
        path = None if self.text_directory is None else self.text_directory / "profile.json"
        published = False
        if path is not None and handle is not None:
            try:
                with completed_writes.collect():
                    write_atomic(path, json.dumps({
                        "handle": str(handle), "host": self.client.hostname,
                        "port": self.client.port,
                    }))
                published = True
            except OSError as error:
                self._warn("publish process registration", error)
        try:
            yield
        finally:
            if published and path is not None:
                try:
                    path.unlink(missing_ok=True)
                except OSError as error:
                    self._warn("retire process registration", error)

    @contextmanager
    def measure_label(self, identity: ProfileIdentity, pid: int, deadline: float) -> Iterator[None]:
        from idhazh.telemetry.machine_api import MachineApiError

        label = self.label = TaskProcessReading(role="label-command", slot=0)
        identity = identity.model_copy(update={"task_name": "work-label-command"})
        handle = None
        try:
            pin = capture_process_pin(pid)
            if pin is None:
                raise MachineApiError("label process pin unavailable")
            handle = self.client.start(identity, inventory={"processes": [{
                "role": label.role, "slot": label.slot, "pin": pin.model_dump(mode="json"),
            }]}, deadline=deadline)
        except (OSError, ValueError, MachineApiError) as error:
            self._warn("open label-command observation", error)
        try:
            yield
        finally:
            if handle is not None:
                try:
                    result = self.client.stop(handle, identity, "success", deadline=deadline)
                    (reading,) = _READINGS.validate_python(result["process_measurements"])
                    if (reading.role, reading.slot) != (label.role, label.slot):
                        raise MachineApiError("label process observation changed slot")
                    self.label = reading
                    if result["process_inventory_coverage"] != "complete":
                        self.incomplete = True
                except (KeyError, OSError, ValueError, MachineApiError) as error:
                    self._warn("close label-command observation", error)

    def file_readings(self, measurement: Mapping[str, object]) -> dict[str, object]:
        readings = _READINGS.validate_python(measurement.get("process_measurements") or [])
        by_slot = {(row.role, row.slot): row for row in readings}
        if self.label is not None:
            by_slot[self.label.role, self.label.slot] = self.label
        complete = measurement.get("process_inventory_coverage") == "complete"
        for entry in (*self.initial, *self._text_pins()):
            key = (entry.role, entry.slot)
            if key not in by_slot:
                by_slot[key] = TaskProcessReading(role=entry.role, slot=entry.slot)
                complete = False
        rows = [row for _, row in sorted(by_slot.items())]
        if len(rows) > MAX_TASK_PROCESSES:
            self._warn("record process inventory overflow", ValueError())
        coverage = "complete" if complete and not self.incomplete else "partial"
        return {
            "process_measurements": [
                row.model_dump(mode="json") for row in rows[:MAX_TASK_PROCESSES]
            ],
            "process_inventory_coverage": coverage,
            "worker_cpu_time_ms": None,
            "worker_rss_peak_kib": None,
        }
