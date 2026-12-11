# Database

Register the Drizzle database your application already uses when providers need
access to the same client, a transaction boundary, or a repository over one
SQL table. `@aponiajs/database` adds these services and runs ordered migrations.
Your application chooses the dialect, opens the connection, and owns its lifetime.

Install the package and Drizzle. This example uses SQLite through Bun.

```bash
bun add @aponiajs/database drizzle-orm
```

Create the table, pass the client to `DatabaseModule.forRoot`, and use
`DatabaseService` to insert a row within a synchronous transaction.

```ts
import { Database } from "bun:sqlite";
import { Module } from "@aponiajs/common";
import { DatabaseModule, DatabaseService } from "@aponiajs/database";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";

const sqlite = new Database(":memory:");
const database = drizzle(sqlite);
database.run(sql`create table audit_log (id text primary key)`);

@Module({ imports: [DatabaseModule.forRoot({ database })] })
class AppModule {}

const application = await AponiaFactory.create(AppModule, { logger: false });
const service = application.get(DatabaseService);
const id = "event-1";
service.transactionSync((tx) => {
  const transaction = tx.client as Pick<typeof database, "run">;
  transaction.run(sql`insert into audit_log (id) values (${id})`);
});
console.log(database.all<{ id: string }>(sql`select id from audit_log`));
await application.close();
sqlite.close();
```

Run the file with `bun run src/main.ts`. The query prints one row with the
ID `event-1`. `DatabaseService.client` returns the same instance you
registered. Use that client for joins, relations, and dialect-specific queries.

## Transactions

Group writes in one transaction when they need to succeed or roll back
together. Use `transactionSync` with a synchronous driver such as Bun SQLite.
With an asynchronous driver, inject `DatabaseService` and await `transaction`.
The callback can await the driver's statements.

```ts
import { Injectable } from "@aponiajs/common";
import { DatabaseService } from "@aponiajs/database";
import { sql } from "drizzle-orm";

@Injectable()
class AuditWriter {
  constructor(private readonly database: DatabaseService) {}

  async record(id: string): Promise<void> {
    await this.database.transaction(async (tx) => {
      await tx.execute(sql`insert into audit_log (id) values (${id})`);
    });
  }
}
```

A synchronous driver finishes the transaction when its callback returns.
Use the driver's synchronous method on `tx.client`, such as SQLite's `run()`
above, so a statement failure throws inside the callback and triggers a
rollback. Keep the transaction handle and its client inside the callback.
Accessing the guarded handle after the callback settles throws
`STALE_LIFETIME`.

## Repositories

Use a repository when a provider repeatedly queries or writes a single table
with an `id` column. The provider below binds the repository to `users` and
uses Drizzle expressions for filtering and ordering. Create the table first.
Register `UsersRepository` as a provider in a module that can inject
`DatabaseService`, then call `add("1", "ada")` and `list()` to read the row.

```ts
import { Injectable } from "@aponiajs/common";
import { DatabaseService, createRepository } from "@aponiajs/database";
import { asc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

const users = sqliteTable("users", { id: text("id").primaryKey(), name: text("name").notNull() });

@Injectable()
class UsersRepository {
  readonly #repository;

  constructor(database: DatabaseService) {
    this.#repository = createRepository(database.client, users);
  }

  add(id: string, name: string) {
    return this.#repository.insert({ id, name });
  }

  list() {
    return this.#repository.findMany({
      where: eq(users.name, "ada"),
      orderBy: [asc(users.id)],
      limit: 10,
      offset: 0,
    });
  }
}
```

The repository also provides `findById`, `count`, `exists`, `insertMany`,
`update`, `updateMany`, `deleteById`, and `deleteMany`. Rows are frozen.
`updateMany` and `deleteMany` return the affected count. Omitting their
condition applies the operation to the entire table.

| Code                       | When it occurs                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_WRITE_FAILED`    | An insert expected to return a row produces none.                                                                                |
| `INVALID_DATABASE_OPTIONS` | The registration is invalid, the driver lacks an operation the service needs, or `findMany` receives an invalid limit or offset. |

## Migrations

Place ordered `.sql` files in a migrations directory. Pass the files to
`DatabaseModule.forRoot` along with the Drizzle client. Import `loadMigrations`
from `@aponiajs/database`.

```ts
DatabaseModule.forRoot({
  database,
  migrations: { files: await loadMigrations("./migrations") },
});
```

`loadMigrations` sorts the files by name. `MigrationRunner` checks the store
and applies each pending file in order. A statement failure stops the run
before the file is recorded. Declared migrations run in `onModuleInit`, before
handlers can receive requests.

Migration records include a SHA-256 checksum. Changing a file that already ran
raises `INVALID_MIGRATION` when the store supports checksum lookup. Add a new
file for a follow-up change. `DatabaseService.migrate()` uses the asynchronous
transaction path, so use a driver that awaits its transaction callback. For
the statement and its record to roll back together, use a store in the same
transaction and a dialect that supports transactional data definition language
(DDL). The in-memory SQLite example above creates its schema directly.

Use a persistent migration store in a deployment that restarts or runs more
than one process. The default `MemoryMigrationStore` tracks applied files for
one process. For concurrent boots, supply a dialect-specific advisory lock in
`migrations.lock`. The runner acquires it before reading the applied set and
calls its release function even when a migration fails.

## Verification

```bash
bun test packages/database
```

[Package README](../../packages/database/README.md) · [Jobs and the Outbox](./queues.md#outbox)
