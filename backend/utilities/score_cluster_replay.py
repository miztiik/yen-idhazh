"""How are full memberships scored against the entire independently labelled roster?"""

from itertools import combinations
from typing import Literal

from idhazh.contracts.story_cluster_replay import BlindedPacket, HumanLabels, PairReading


def verify_labels(packet: BlindedPacket, labels: HumanLabels) -> None:
    if (
        packet.source_commit != labels.source_commit
        or packet.roster_sha256 != labels.roster_sha256
        or set(labels.labels) != {one.alias for one in packet.entries}
    ):
        raise ValueError("Human labels must cover exactly the frozen blinded roster")


def score_memberships(
    packet: BlindedPacket, labels: HumanLabels | None,
    roster: set[str], groups: tuple[tuple[str, ...], ...], today: str,
) -> tuple[PairReading, ...]:
    flattened = [item for group in groups for item in group]
    if len(flattened) != len(set(flattened)) or not set(flattened) <= roster:
        raise ValueError("Final membership repeats an article or leaves the fixed roster")
    if labels is None:
        return ()
    verify_labels(packet, labels)
    entries = {one.replay_item_id: one for one in packet.entries}
    if not roster <= entries.keys():
        raise ValueError("Replay roster is not part of the frozen labelled packet")
    assigned = {
        frozenset(pair)
        for group in groups for pair in combinations(group, 2)
    }
    readings: list[PairReading] = []
    for split in ("calibration", "held-out"):
        events = set(
            labels.calibration_events if split == "calibration" else labels.held_out_events
        )
        selected = sorted(
            item for item in roster if labels.labels[entries[item].alias] in events
        )
        for relation in ("same-day", "cross-day"):
            total = tp = fp = fn = predicted_count = 0
            for left, right in combinations(selected, 2):
                a, b = entries[left], entries[right]
                if a.day.isoformat() != today and b.day.isoformat() != today:
                    continue
                if (a.day == b.day) != (relation == "same-day"):
                    continue
                total += 1
                predicted = frozenset((left, right)) in assigned
                actual = labels.labels[a.alias] == labels.labels[b.alias]
                predicted_count += predicted
                tp += predicted and actual
                fp += predicted and not actual
                fn += actual and not predicted
            typed_split: Literal["calibration", "held-out"] = (
                "calibration" if split == "calibration" else "held-out"
            )
            typed_relation: Literal["same-day", "cross-day"] = (
                "same-day" if relation == "same-day" else "cross-day"
            )
            readings.append(
                PairReading(
                    relation=typed_relation, split=typed_split, roster_pairs=total,
                    assigned_pairs=predicted_count, true_positives=tp, false_positives=fp,
                    false_negatives=fn, precision=tp / (tp + fp) if tp + fp else None,
                    recall=tp / (tp + fn) if tp + fn else None,
                )
            )
    return tuple(readings)
