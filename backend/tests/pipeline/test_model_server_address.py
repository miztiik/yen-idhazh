"""Does the address in `config/` decide where a stage posts, with nobody naming one?

Until 2026-09-23 it did not, and no test would have said so. The address was a
default argument bound when `idhazh.llm.server` was imported, at eighteen sites,
and no caller anywhere overrode one - so a config field could have been added,
validated, published in the schema and typed into the frontend, and every item
would still have gone to the module constant.

That is why this runs a whole stage rather than reading a resolver's return
value. A resolver test passes on a tree where nothing calls the resolver.
"""

from __future__ import annotations

from pathlib import Path

from pytest import MonkeyPatch
from support.server import RecordedEndpoint

from idhazh import config
from idhazh.stages.work import stage_work

from ._builders import (
    REFUSED_COMPLETION,
    a_config_pointing_at,
    captured_article_fetch,
    isolate_ledgers,
    plan,
    selection_read_from,
    with_an_analysis_service,
)


def work_one_article_with(settings: config.Settings) -> None:
    """The work stage over one prepared article, told no `model_endpoint`.

    That is how every production caller calls it, so the address can only come from `settings`.
    """
    with with_an_analysis_service(settings) as read:
        run_plan, prepared = selection_read_from(
            plan(item_count=1), captured_article_fetch, read
        )
        stage_work(run_plan, settings=read, scorer=None, prepared=prepared)


def test_a_stage_nobody_gave_an_address_posts_where_the_config_says(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The oracle the eighteen default arguments defeated.

    `stage_work` is called with no `model_endpoint` at all, which is how every
    production caller calls it. The server it has to reach is on a port the
    operating system picked this second, so no constant in the tree can name it:
    the address can only have come from the config this test wrote.

    The server refuses every completion, because the words are not the subject.
    What is asserted is that the requests arrived at all - they cannot have,
    unless the address travelled from `config/` through the stage to the wire.
    """
    isolate_ledgers(tmp_path, monkeypatch)

    with RecordedEndpoint(503, REFUSED_COMPLETION.read_bytes()) as server:
        # The port is this second's, so the config is the only place it exists.
        settings = a_config_pointing_at(tmp_path, server.base_url)
        assert settings.app.model_server.base_url == server.base_url

        work_one_article_with(settings)

    assert server.served > 0, (
        "the stage posted nothing to the server the config named, so the address it "
        "used came from somewhere else"
    )


def test_moving_the_address_moves_where_the_stage_posts(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """Two configs, two servers, and each one answers only its own run.

    The previous test cannot tell an address that came from config from one that
    happened to match. This one changes the value and nothing else, and the
    second server sees the traffic the first one did not.
    """
    isolate_ledgers(tmp_path, monkeypatch)

    with RecordedEndpoint(503, REFUSED_COMPLETION.read_bytes()) as named:
        with RecordedEndpoint(503, REFUSED_COMPLETION.read_bytes()) as ignored:
            work_one_article_with(a_config_pointing_at(tmp_path, named.base_url))
            assert named.served > 0, "the config named this server and it saw nothing"
            assert ignored.served == 0, "a server the config does not name was posted to"
