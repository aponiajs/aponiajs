# Operations

Use this section when moving an AponiaJS application into service, planning a framework release, or asking a coding agent to change a project. Each guide gives you the checks to run before you hand off the result.

## When to read what

| Task                                                                                                                 | Guide                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Choose a listening server or a hosted handler. Configure probes, shutdown, and shared stores before sending traffic. | [Deploying an application](./deployment.md)                                             |
| Prepare a version bump, promote a release, or recover a failed npm publication.                                      | [Releasing npm packages](./releasing.md)                                                |
| Migrate an application from v1 to v2, or check whether v2.0.0 is ready to cut.                                       | [Migrating to v2](./migrating-to-v2.md) · [v2.0.0 cut checklist](./v2-cut-checklist.md) |
| Give an agent the project rules, verify a framework capability, or review the evidence for a change.                 | [Working with AI agents](./ai-agents.md)                                                |

## Start here

For a first rollout, choose the host and replica count. Use those choices to decide which state must survive a restart or be shared across replicas. Then run the probe and route checks in the [deployment guide](./deployment.md).

For work on the framework itself, choose the target release branch before making the first commit. For an agent working on a project, start with the nearest `AGENTS.md` and use the CLI to verify the release contract. [Release branches](./releasing.md#release-branches) · [Agent Surface](../agent/README.md)

Return to the [documentation index](../README.md).
