"""Does the independent labelling utility preserve machine and human evidence?"""

from pathlib import Path

import pytest
from support.paths import CONTRACT_FIXTURES_DIR

from idhazh.contracts.review_queue import ReviewQueue
from idhazh.contracts.visual import VisualType
from idhazh.contracts.visual_label import VisualLabel
from idhazh.evals.visual_labels import summarize_visual_labels
from utilities.visual_labels import (
    append_visual_label,
    create_visual_label_draw,
    load_named_visual_label_rows,
    next_unlabelled_visual,
    published_item_url,
    read_visual_label_draw,
)

pytestmark = pytest.mark.visual
QUEUE = CONTRACT_FIXTURES_DIR / "review-queue" / "published-pie-and-bubble.json"
BASE = "https://published.example"
LABELLED_AT = "2026-10-27T11:32:00Z"


def test_draw_links_and_counts_the_actual_rendered_types(tmp_path: Path) -> None:
    queue = ReviewQueue.read(QUEUE)
    pie, bubble = queue.rows
    downgraded = pie.model_copy(update={
        "item_id": "ai-03", "visual_id": "e" * 64, "rendered_type": VisualType.BAR,
    })
    payload = queue.model_dump(mode="json")
    payload["rows"].append(downgraded.model_dump(mode="json"))
    payload["census"][0].update(seen=3, kept=3)
    queue_path = tmp_path / "queue.json"
    queue_path.write_text(ReviewQueue.model_validate(payload).to_json(), encoding="utf-8")
    bundle = create_visual_label_draw(queue_path, published_base_url=BASE, root=tmp_path)
    assert create_visual_label_draw(queue_path, published_base_url=BASE, root=tmp_path).draw == bundle.draw
    assert pie.visual_id is not None and bubble.visual_id is not None and downgraded.visual_id is not None
    assert published_item_url(bundle, pie.visual_id) == f"{BASE}/{queue.date}/#ai-01"
    with pytest.raises(ValueError, match="not in this draw"):
        published_item_url(bundle, downgraded.visual_id)

    reviewers = ("reviewer-one", "reviewer-two")
    answers = {
        pie.item_id: (VisualLabel.KEEP, VisualLabel.DISCARD),
        bubble.item_id: (VisualLabel.KEEP, VisualLabel.KEEP),
    }
    for index, reviewer in enumerate(reviewers):
        while candidate := next_unlabelled_visual(tmp_path, bundle, reviewer_id=reviewer):
            _, visual_id, row = candidate
            assert append_visual_label(
                tmp_path, draw_id=bundle.draw.draw_id, reviewer_id=reviewer, visual_id=visual_id,
                label=answers[row.item_id][index], labelled_at=LABELLED_AT, page_is_live=True,
            )
    pie_id = pie.visual_id

    def answer_pie(label: VisualLabel) -> bool:
        return append_visual_label(
            tmp_path, draw_id=bundle.draw.draw_id, reviewer_id=reviewers[0], visual_id=pie_id,
            labelled_at=LABELLED_AT, page_is_live=True, label=label,
        )

    assert not answer_pie(VisualLabel.KEEP)
    with pytest.raises(ValueError, match="cannot change a label"):
        answer_pie(VisualLabel.DISCARD)

    (tmp_path / bundle.draw.draw_id / "not-requested.csv").write_text("not,a,label,file\n", encoding="utf-8")
    labels = load_named_visual_label_rows(tmp_path, draw_id=bundle.draw.draw_id, reviewer_ids=reviewers)
    pie_result, bubble_result = summarize_visual_labels(
        bundle.queue, labels, draw_id=bundle.draw.draw_id, reviewer_ids=reviewers,
    )
    assert (pie_result.machine_planned, pie_result.machine_rendered, pie_result.keep_rate) == (2, 1, 0.5)
    assert (pie_result.overlap_visuals, pie_result.agreeing_pairs, pie_result.reviewer_pairs) == (1, 0, 1)
    assert (bubble_result.machine_planned, bubble_result.machine_rendered, bubble_result.keep_rate) == (1, 1, 1.0)
    assert (bubble_result.overlap_visuals, bubble_result.agreeing_pairs, bubble_result.reviewer_pairs) == (1, 1, 1)


def test_a_draw_directory_cannot_be_read_as_a_different_draw(tmp_path: Path) -> None:
    first = create_visual_label_draw(QUEUE, published_base_url=BASE, root=tmp_path)
    second = create_visual_label_draw(QUEUE, published_base_url="https://elsewhere.example", root=tmp_path)
    first_dir = tmp_path / first.draw.draw_id
    second_dir = tmp_path / second.draw.draw_id
    for file in ("draw.json", "queue.json"):
        (second_dir / file).write_bytes((first_dir / file).read_bytes())
    with pytest.raises(ValueError, match="does not match the requested draw"):
        read_visual_label_draw(tmp_path, second.draw.draw_id)


def test_a_human_rate_is_not_quotable_without_reviewer_overlap(tmp_path: Path) -> None:
    bundle = create_visual_label_draw(QUEUE, published_base_url=BASE, root=tmp_path)
    row = bundle.queue.rows[0]
    assert row.visual_id is not None
    with pytest.raises(ValueError, match="exact published page is live"):
        append_visual_label(
            tmp_path, draw_id=bundle.draw.draw_id, reviewer_id="reviewer-one", visual_id=row.visual_id,
            label=VisualLabel.KEEP, labelled_at=LABELLED_AT, page_is_live=False,
        )
    assert append_visual_label(
        tmp_path, draw_id=bundle.draw.draw_id, reviewer_id="reviewer-one", visual_id=row.visual_id,
        label=VisualLabel.KEEP, labelled_at=LABELLED_AT, page_is_live=True,
    )
    reviewers = ("reviewer-one", "reviewer-two")
    labels = load_named_visual_label_rows(tmp_path, draw_id=bundle.draw.draw_id, reviewer_ids=reviewers)
    evidence = summarize_visual_labels(bundle.queue, labels, draw_id=bundle.draw.draw_id, reviewer_ids=reviewers)
    assert evidence[0].overlap_visuals == 0
    assert evidence[0].reviewer_pairs == 0
    assert evidence[0].keep_rate is None
