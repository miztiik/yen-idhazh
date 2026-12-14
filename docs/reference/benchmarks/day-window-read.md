# A 90-day window at month grain against day grain

**Last Updated**: 2026-12-13

Living, one question one answer: what does a 90-day windowed read cost over
month files against day files? The reading below was taken on 2026-09-11. It
measured the seen ledger's reader, `ledger.load_seen`, which has since been
removed; its instrument went with the CSV reader it measured, and git history
holds both. A re-run of this measurement REPLACES this page and moves
**Last Updated**.

The trade is **more file handles for fewer bytes**: a 90-day cover opens at most
4 month files or 91 day files, and 4 month shards can hold up to 120 days of rows
where the 91 day files hold only the days the window names.

## Conditions

| | |
| --- | --- |
| Instrument | `backend/utilities/measure_day_window.py`, default arguments; deleted, git history holds it |
| Runtime | CPython 3.14.2, Windows 11 (26200) |
| Box | A developer machine, not a runner. Nothing else heavy was running |
| Fixture | 120 consecutive days, 3,152 sight rows a day, 378,240 rows in all |
| Window | 90 days, anchored on 2026-09-07 |
| Passes | 9 a case, **interleaved** - month, day, month, day, in one process |

The 3,152 rows a day is the median day of the committed sight ledger on
2026-09-11 (67,205 rows over 20 days), so the fixture is the shape the read met
rather than a number somebody liked.

**Both cases read one row list written twice.** The rows are identical and only
the layout differs, so a difference between the cases is the layout and cannot be
the data. The month case ran `ledger.load_seen` itself. The day case ran the same
reduction over `<YYYY>/<MM>/<DD>.csv` files the instrument wrote, which was the
layout being priced.

**The cases are interleaved because a stopwatch here measures the page cache.**
The same bounded reads over one fixture came out 16.6 percent apart minutes apart
on this project
([`../../concepts/growing-reads.md`](../../concepts/growing-reads.md#what-the-cover-bought)).
Running one case to completion and then the other measures the order they ran in.

## The cases

| Case | Files opened | Rows read | Median | Spread |
| --- | --- | --- | --- | --- |
| month | 4 | 312,048 | 2,826.9 ms | 638.7 ms |
| day | 91 | 286,832 | 2,727.8 ms | 499.3 ms |

The day case opens **87 more files** and reads **25,216 fewer rows**, which is
25.2 thousand rows of the 312.0 thousand the month case reads - 8.1 percent of
them, and every one of them a day outside the window. The two counts check out
by hand: 91 day files at 3,152 rows is 286,832 exactly, and the four month
shards the window touches hold 99 of the fixture's days rather than 91.

The day case's median is **99.1 ms faster, 3.5 percent**, and both spreads are
larger than that gap - 22.6 percent of the median on the month case and 18.3
percent on the day case.

## What it settles

**The clock does not separate the two layouts**, and the two counts that have no
spread both favour the day grain. 87 more file handles cost less than 25,216
rows of reading on this box.

## What it does not settle

- **Nothing about a runner.** A duration taken on a developer machine does not
  travel to a runner. The file and row counts are arithmetic and do travel; the
  milliseconds do not.
- **Nothing about a wider row.** A sight row is 118.5 bytes, so the bytes-saved
  side of the trade is small here while the handle side is the same for any
  ledger; a wider row saves more bytes for each day skipped.
- **Nothing about a window that is not 90 days.** A 31-day window opens 32 day
  files against at most 2 month shards, so the handle ratio is different.

## See also

- [`../pipeline-cost.md`](../pipeline-cost.md) - how a measured reading is recorded, with its hardware and date.
- [`../../concepts/partitions.md`](../../concepts/partitions.md) - what a partition is at either grain.
- [`../../../CLAUDE.md`](../../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
