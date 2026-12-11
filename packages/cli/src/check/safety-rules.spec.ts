import { describe, expect, test } from "bun:test";
import { analyzeSafetySources, type SafetySource } from "./safety-rules.ts";

function analyze(source: string, file = "src/users/users.service.ts"): readonly string[] {
  return analyzeSafetySources([{ file, source }]).map((issue) => issue.code);
}

function analyzeAll(sources: readonly SafetySource[]) {
  return analyzeSafetySources(sources);
}

describe("aponia check APO-E101", () => {
  // Each analysis builds a fresh in-memory ts-morph project, which is slow;
  // the timeout is generous so a slow machine does not flake the suite.
  test("flags a request-scoped value stored in a singleton field", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  lastUser: unknown;

  constructor(private readonly context: RequestContextService) {}

  remember(): void {
    const user = this.context.current();
    this.lastUser = user;
  }
}
`,
      },
    ]);

    // The same write is also mutable shared state, so APO-E102 fires on it
    // too; this test pins the APO-E101 finding.
    const e101 = issues.filter((issue) => issue.code === "APO-E101");
    expect(e101).toHaveLength(1);
    expect(e101[0]?.code).toBe("APO-E101");
    expect(e101[0]?.title).toContain('field "lastUser" of "UsersService"');
    expect(e101[0]?.line).toBe(11);
    expect(e101[0]?.snippet).toContain("this.lastUser = user;");
    expect(e101[0]?.help).toContain("RequestContextService.scoped()");
  }, 20000);

  test("flags a scoped value read through .get() when the file uses Scoped", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.service.ts",
        source: `import { Injectable } from "@aponiajs/common";
import { Scoped } from "@aponiajs/lifetimes";

@Injectable()
class UsersService {
  lastUser: unknown;

  remember(scoped: Scoped<unknown>): void {
    const user = this.scope.get();
    this.lastUser = user;
  }
}
`,
      },
    ]);

    // The same write is also mutable shared state, so APO-E102 fires on it
    // too; this test pins the APO-E101 finding.
    expect(issues.filter((issue) => issue.code === "APO-E101")).toHaveLength(1);
  });

  test("passes a request-scoped class that stores the same value", () => {
    expect(
      analyze(`import { Injectable, Scope } from "@aponiajs/common";

@Injectable({ scope: Scope.REQUEST })
class UsersService {
  lastUser: unknown;

  remember(): void {
    const user = this.context.current();
    this.lastUser = user;
  }
}
`),
    ).toEqual([]);
  });

  test("passes a value read through scoped(), whose callback runs inside the request", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  remember(): void {
    this.context.scoped((user) => {
      console.log(user);
    });
  }
}
`),
    ).toEqual([]);
  });
  test("flags a value that reaches a field through a local assignment", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    let user: unknown;
    user = this.context.current();
    this.lastUser = user;
  }
}
`),
    ).toEqual(["APO-E101", "APO-E102"]);
  });

  test("reports a field stored twice only once", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    this.lastUser = this.context.current();
    this.lastUser = this.context.current();
  }
}
`,
      },
    ]);

    expect(issues.filter((issue) => issue.code === "APO-E101")).toHaveLength(1);
  });

  test("ignores a request-scoped value stored through an element access", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    const user = this.context.current();
    this["lastUser"] = user;
  }
}
`,
      },
    ]);

    // An element access is not a field write the rule names, so it is not
    // reported as a stored request-scoped value.
    expect(issues.filter((issue) => issue.code === "APO-E101")).toEqual([]);
  });

  test("skips a method that declares no body", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
abstract class UsersService {
  lastUser: unknown;

  abstract remember(): void;

  store(): void {
    this.lastUser = this.context.current();
  }
}
`,
      },
    ]);

    expect(issues.filter((issue) => issue.code === "APO-E101")).toHaveLength(1);
  });

  test("tracks a value through locals, containers, and calls", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    const user = this.context.current();
    const fn = (user) => user;
    const name = user.name;
    const obj = { key: user, user() { return 1; } };
    const cls = class { prop = 1; method() { return 1; } };
    const ok = user !== undefined;
    const nope = current();
    const other = this.context.peek();
    console.log(fn, name, obj, cls, ok, nope, other);
    this.lastUser = user;
  }
}
`),
    ).toEqual(["APO-E101", "APO-E102"]);
  });

  test("flags a class decorated through a namespace import", () => {
    expect(
      analyze(`import * as common from "@aponiajs/common";

@common.Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    this.lastUser = this.context.current();
  }
}
`),
    ).toEqual(["APO-E101", "APO-E102"]);
  });

  test("passes a class whose decorator names no call", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable
class UsersService {
  lastUser: unknown;

  remember(): void {
    this.lastUser = this.context.current();
  }
}
`),
    ).toEqual([]);
  });
});

describe("aponia check APO-E102", () => {
  test("flags a field written outside the constructor", () => {
    const issues = analyzeAll([
      {
        file: "src/counter/counter.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`,
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("APO-E102");
    expect(issues[0]?.title).toContain('field "count"');
    expect(issues[0]?.line).toBe(8);
    expect(issues[0]?.help).toContain("RwCell");
  });

  test("passes a field written only in the constructor", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  total = 0;

  constructor() {
    this.total = 42;
  }
}
`),
    ).toEqual([]);
  });

  test("passes a field guarded by RwCell", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";
import { RwCell } from "@aponiajs/lifetimes";

@Injectable()
class CounterService {
  count = new RwCell(0);

  increment(): void {
    this.count.set(1);
  }
}
`),
    ).toEqual([]);
  });

  test("passes a field mutated only through a method call", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class AuditService {
  #audit: string[] = [];

  record(entry: string): void {
    this.#audit.push(entry);
  }
}
`),
    ).toEqual([]);
  });
  test("flags a field incremented outside the constructor", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  increment(): void {
    this.count++;
  }
}
`),
    ).toEqual(["APO-E102"]);
  });

  test("passes reads that never write a field", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  describe(): void {
    if (this.count === 1) {
      console.log("one");
    }
    const negated = !this.count;
    console.log(negated);
  }
}
`),
    ).toEqual([]);
  });
});

describe("aponia check APO-E103", () => {
  test("flags a transaction handle stored in a field", () => {
    const issues = analyzeAll([
      {
        file: "src/orders/orders.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  lastTx: unknown;

  save(): void {
    this.database.transaction((tx) => {
      this.lastTx = tx;
    });
  }
}
`,
      },
    ]);

    // The same write is also mutable shared state, so APO-E102 fires on it
    // too; this test pins the APO-E103 finding.
    const e103 = issues.filter((issue) => issue.code === "APO-E103");
    expect(e103).toHaveLength(1);
    expect(e103[0]?.code).toBe("APO-E103");
    expect(e103[0]?.title).toContain('handle "tx"');
    expect(e103[0]?.line).toBe(9);
    expect(e103[0]?.help).toContain("only inside the transaction callback");
  });

  test("flags a transaction handle returned from its callback", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): unknown {
    return this.database.transaction((tx) => tx);
  }
}
`),
    ).toEqual(["APO-E103"]);
  });

  test("passes a handle used only inside its callback", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(order: unknown): void {
    this.database.transaction((tx) => {
      tx.insert(order);
    });
  }
}
`),
    ).toEqual([]);
  });
  test("passes a transaction callback that takes no handle", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): void {
    this.database.transaction(async () => {
      console.log("committed");
    });
  }
}
`),
    ).toEqual([]);
  });

  test("passes a transaction with no handle and with assignments that keep the handle inside", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): void {
    let kept: unknown;
    this.database.transaction();
    this.database.transaction((tx) => {
      tx.attempts += 1;
      kept = 42;
    });
    console.log(kept);
  }
}
`),
    ).toEqual([]);
  });

  test("flags a handle exposed through containers", () => {
    const issues = analyzeAll([
      {
        file: "src/orders/orders.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): void {
    const flag = true;
    let kept: unknown;
    this.database.transaction((tx) => {
      kept = [tx];
    });
    this.database.transaction((tx) => {
      kept = { tx };
    });
    this.database.transaction((tx) => {
      kept = { ...tx };
    });
    this.database.transaction((tx) => {
      kept = flag ? tx : null;
    });
    this.database.transaction((tx) => {
      kept = tx + "";
    });
    this.database.transaction((tx) => {
      kept = (tx);
    });
    this.database.transaction((tx) => {
      kept = !tx;
    });
    console.log(kept);
  }
}
`,
      },
    ]);

    expect(issues.filter((issue) => issue.code === "APO-E103")).toHaveLength(7);
  });

  test("flags a handle assigned to a variable outside its callback", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): void {
    let kept: unknown;
    this.database.transaction((tx) => {
      kept = tx;
    });
  }
}
`),
    ).toEqual(["APO-E103"]);
  });

  test("flags a handle that reaches a field through a callback local", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  lastTx: unknown;

  save(): void {
    this.database.transaction((tx) => {
      const kept = tx;
      this.lastTx = kept;
    });
  }
}
`),
    ).toEqual(["APO-E102", "APO-E103"]);
  });

  test("flags a handle returned from a block-bodied callback", () => {
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";

@Injectable()
class OrdersService {
  save(): unknown {
    return this.database.transaction((tx) => {
      return tx;
    });
  }
}
`),
    ).toEqual(["APO-E103"]);
  });
});

describe("aponia check APO-E104", () => {
  test("flags a route that reads @Body() with no schema and no validation model", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("APO-E104");
    expect(issues[0]?.title).toContain('route "POST /users"');
    expect(issues[0]?.line).toBe(6);
    expect(issues[0]?.snippet).toContain("@Body()");
    expect(issues[0]?.help).toContain("@Post({ body: <Model> })");
  });

  test("passes a route whose decorator declares a body schema slot", () => {
    expect(
      analyze(
        `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post({ body: CreateUser })
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`,
        "src/users/users.controller.ts",
      ),
    ).toEqual([]);
  });

  test("passes a route whose body parameter types a @Validation() model", () => {
    const issues = analyzeAll([
      {
        file: "src/users/create-user.model.ts",
        source: `import { Validation } from "@aponiajs/common";

const createUserSchema = { name: "string" };

@Validation(createUserSchema)
class CreateUser {}
`,
      },
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues).toEqual([]);
  });

  test("passes a route with no @Body() parameter", () => {
    expect(
      analyze(
        `import { Controller, Get } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Get()
  list(): string {
    return "users";
  }
}
`,
        "src/users/users.controller.ts",
      ),
    ).toEqual([]);
  });
  test("flags a route with no controller path and no route path", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

@Controller()
class UsersController {
  @Post()
  create(@Body() body: unknown): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues.map((issue) => issue.code)).toEqual(["APO-E104"]);
    expect(issues[0]?.title).toContain('route "POST /"');
  });

  test("flags a route with both a controller path and a route path, joining them", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post("create")
  create(@Body() body: CreateUser): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("APO-E104");
    expect(issues[0]?.title).toContain('route "POST /users/create"');
  });

  test("flags a body whose type is a qualified name", () => {
    expect(
      analyze(`import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: models.CreateUser): string {
    return "created";
  }
}
`),
    ).toEqual(["APO-E104"]);
  });

  test("flags a body whose type is a union", () => {
    expect(
      analyze(`import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: CreateUser | UpdateUser): string {
    return "created";
  }
}
`),
    ).toEqual(["APO-E104"]);
  });

  test("flags a route with a helper class in the same file", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

class Helper {
  format(name: string): string {
    return name;
  }
}

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: unknown): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues.map((issue) => issue.code)).toEqual(["APO-E104"]);
  });

  test("flags a body parameter with no type annotation", () => {
    expect(
      analyze(`import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body): string {
    return "created";
  }
}
`),
    ).toEqual(["APO-E104"]);
  });

  test("flags a route with no route path under a controller path", () => {
    const issues = analyzeAll([
      {
        file: "src/users/users.controller.ts",
        source: `import { Body, Controller, Post } from "@aponiajs/common";

@Controller("users")
class UsersController {
  @Post()
  create(@Body() body: unknown): string {
    return "created";
  }
}
`,
      },
    ]);

    expect(issues.map((issue) => issue.code)).toEqual(["APO-E104"]);
    expect(issues[0]?.title).toContain('route "POST /users"');
  });
});

describe("aponia check APO-E105", () => {
  test("flags an Owned value that is never consumed or closed", () => {
    const issues = analyzeAll([
      {
        file: "src/leases/leases.service.ts",
        source: `import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const lease = new Owned({ id: 1 });
  console.log(lease.peek());
}
`,
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("APO-E105");
    expect(issues[0]?.title).toContain('owned value "lease"');
    expect(issues[0]?.line).toBe(4);
    expect(issues[0]?.help).toContain("using lease = new Owned(...)");
  });

  test("passes an Owned value declared with using", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  using lease = new Owned({ id: 1 });
  console.log(lease.peek());
}
`),
    ).toEqual([]);
  });

  test("passes an Owned value that is consumed", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const lease = new Owned({ id: 1 });
  lease.consume();
}
`),
    ).toEqual([]);
  });

  test("passes an Owned value returned to its new owner", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): Owned<unknown> {
  const lease = new Owned({ id: 1 });
  return lease;
}
`),
    ).toEqual([]);
  });
  test("flags an Owned value beside other declarations in the same file", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const other = 1;
  const cache = new Map();
  const lease = new Owned({ id: 1 });
  console.log(other, cache, lease.peek());
}
`),
    ).toEqual(["APO-E105"]);
  });

  test("flags an Owned value reached through a namespace import", () => {
    expect(
      analyze(`import * as compiler from "@aponiajs/lifetimes";

function open(): void {
  const lease = new compiler.Owned({ id: 1 });
  console.log(lease.peek());
}
`),
    ).toEqual(["APO-E105"]);
  });

  test("passes an Owned value destructured out of its wrapper", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const { key } = new Owned({ key: "42" });
  console.log(key);
}
`),
    ).toEqual([]);
  });

  test("flags an Owned value opened at the top level", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

const lease = new Owned({ id: 1 });
console.log(lease.peek());
`),
    ).toEqual(["APO-E105"]);
  });

  test("passes an Owned value handed to another call", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const lease = new Owned({ id: 1 });
  handOff(lease);
}
`),
    ).toEqual([]);
  });

  test("passes an Owned value handed to a constructor", () => {
    expect(
      analyze(`import { Owned } from "@aponiajs/lifetimes";

function open(): void {
  const lease = new Owned({ id: 1 });
  const holder = new Holder(lease);
  console.log(holder);
}
`),
    ).toEqual([]);
  });
});

describe("aponia check analysis", () => {
  test("returns no issues for an empty project", () => {
    expect(analyzeSafetySources([])).toEqual([]);
  });

  test("reads past a decorator from another package's namespace", () => {
    // A decorator call on a namespace the file did not import from
    // `@aponiajs/common` is not an Aponia decorator, so the analysis reads
    // past it and still checks the class its own decorator marks.
    expect(
      analyze(`import { Injectable } from "@aponiajs/common";
import * as other from "./other";

@other.Thing()
@Injectable()
class UsersService {
  lastUser: unknown;

  remember(): void {
    this.lastUser = this.context.current();
  }
}
`),
    ).toEqual(["APO-E101", "APO-E102"]);
  });

  test("reports findings from every file in one pass", () => {
    const issues = analyzeAll([
      {
        file: "src/a/a.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class AService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`,
      },
      {
        file: "src/b/b.service.ts",
        source: `import { Injectable } from "@aponiajs/common";

@Injectable()
class BService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`,
      },
    ]);

    expect(issues.map((issue) => issue.code)).toEqual(["APO-E102", "APO-E102"]);
    expect(issues.map((issue) => issue.file)).toEqual(["src/a/a.service.ts", "src/b/b.service.ts"]);
  });
});
