# @aponiajs/mapped-types

```bash
bun add @aponiajs/mapped-types@alpha
```

Mapped DTO utilities (`PartialType`, `PickType`, `OmitType`, `IntersectionType`) for AponiaJS validation models.

The package depends on `@aponiajs/common` and `typebox`; both install with
it.

## Usage

```ts
import { createDto } from "@aponiajs/common";
import { IntersectionType, OmitType, PartialType, PickType } from "@aponiajs/mapped-types";
import { Type } from "typebox";

class CreateUserDto extends createDto(
  Type.Object({
    id: Type.String(),
    email: Type.String(),
    password: Type.String(),
  }),
) {}

export class UpdateUserDto extends PartialType(CreateUserDto) {}
export class PublicUserDto extends OmitType(CreateUserDto, ["password"] as const) {}
export class UserCredentialsDto extends PickType(CreateUserDto, ["email", "password"] as const) {}
export class MergedUserDto extends IntersectionType(PublicUserDto, UserCredentialsDto) {}
```

## How derivation works

Each helper returns a new class extending the source class, with the mapped
instance type (`Partial<T>`, `Pick<T, K>`, `Omit<T, K>`, or `A & B`).

When the source class carries a TypeBox schema — declared with
`@Validation()` / `createDto()`, or as a static `schema` property — the
helper transforms that schema with the matching TypeBox operation
(`Type.Partial`, `Type.Pick`, `Type.Omit`, `Type.Intersect`) and attaches
the result to the derived class as its validation model, also readable as
the derived class's readonly `schema` property. Derived DTOs therefore
validate exactly like hand-written ones, and helpers compose: the output of
one helper is a valid input to the next, as `MergedUserDto` above shows.

Plain classes work too. A class with no validation metadata and no static
`schema` derives a class with the mapped instance type and no runtime
schema, which is useful for type-only DTO shapes. The one restriction is
`IntersectionType`: both classes must declare schemas or neither may —
mixing a schema-bearing class with a plain class throws an `AponiaError`
with code `INVALID_VALIDATION_MODEL`.

See the [complete package catalog](../../docs/reference/packages.md) for
every package.
