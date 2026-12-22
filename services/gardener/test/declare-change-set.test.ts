/** Does a change set refuse to write what it deletes, count a delete as looked at, and forget a period it rolls back? */
import { describe, expect, test } from "bun:test";
import { ChangeSet } from "../src/declare-change-set";

const bytes = { bytes: new Uint8Array([1]) };

describe("a change set", () => {
  test("never both writes and deletes one path, in either order", () => {
    const changes = new ChangeSet();
    changes.write("state/a", bytes);
    expect(() => changes.delete("state/a", 1)).toThrow("written earlier");
    changes.delete("state/b", 1);
    expect(() => changes.write("state/b", bytes)).toThrow("deleted earlier");
  });

  test("a delete is looked at, and a rollback forgets every decision after its savepoint", () => {
    const changes = new ChangeSet();
    changes.look(["state/kept"]);
    changes.delete("state/old", 5);
    const savepoint = changes.savepoint();
    changes.write("state/set-aside/x", bytes);
    changes.delete("state/x", 0);
    changes.setAside("state/x");
    changes.note({ note: "set-aside", subject: "2026-09-01" });

    changes.rollback(savepoint);

    expect(changes.writes).toEqual([]);
    expect(changes.deletes).toEqual([{ path: "state/old", weight: 5 }]);
    expect(changes.looked).toEqual(["state/kept", "state/old"]);
    expect([changes.setAsidePaths, changes.recovered]).toEqual([[], []]);
    expect(() => changes.write("state/x", bytes)).not.toThrow();
  });
});
