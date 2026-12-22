/** How many columns does a ledger's packed file hold: its row contract's fields and the identity each row keeps? */
import { appendIdentityColumns, describeObjectSchema, type DoorLedgerDeclaration } from "@idhazh/ledger-file-writer";
import { TaskInputError } from "./declare-task-errors";

export function countLedgerColumns<Row extends object>(declaration: DoorLedgerDeclaration<Row>): number {
  const [newest] = declaration.admission.contracts;
  if (newest === undefined) throw new TaskInputError(`${declaration.ledger} declares no row contract`);
  return appendIdentityColumns(describeObjectSchema(newest.schema).fields).length;
}
