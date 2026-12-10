# Tooling

Use the Aponia CLI to create an application, add a feature, or build a project. If several applications need the same code, generate a workspace library or prepare a package for npm. This section covers those commands and the contracts for shared packages.

## When to read what

| Page                                                          | Use it to                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Aponia CLI](./cli.md)                                        | Install `aponia`, generate a resource, add a workspace application, or build.                     |
| [Dynamic module descriptors](./dynamic-module-descriptors.md) | Record `forRoot()` / `forRootAsync()` registrations as descriptor data instead of declining them. |
| [Authoring a library](./libraries.md)                         | Share code through a workspace alias or check and publish it as a package.                        |
| [Authoring a plugin package](./plugin-packages.md)            | Contribute routes or request policies through a platform-neutral module.                          |
| [Discovery](./discovery.md)                                   | Resolve decorator registries through the container with one shared seam.                          |
| [Marketplace](./marketplace.md)                               | Find a curated library, read the trust levels, and propose an entry.                              |

## Start here

If you are starting your first application, follow the steps from installation to the running starter. [Install and generate](../learn/02-install-and-generate.md)

If you already have an application, run `aponia --version` to check the CLI, then look up the command for your task. [Aponia CLI](./cli.md)

Return to the [documentation index](../README.md).
