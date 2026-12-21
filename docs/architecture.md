# Architecture

A session starts with a root question. A topic has a parent and two independent properties: its working state (open, parked or resolved) and the user's stance (proposed, confirmed or rejected). Parking an idea does not reject it. Scope can be inherited, responsibility cannot. A received answer is not an approval.

- `src/domain` owns session transitions, goals, decision requests and continuation eligibility. User actions and agent proposals enter through separate paths. Agents cannot overwrite user corrections or award progress.
- `src/application` coordinates a workspace through a session store, a thread gateway and an optional activity reader. It prepares scoped prompts and checkpoints. Missing activity is unknown, not proof that a child has stopped.
- `src/adapters` implements persistence and T3 integration. SQLite commits the session, undo snapshot and revision event together. The optional T3 activity reader depends on a local database projection; schema changes can disable activity tracking.
- `src/server.ts` connects those adapters to the loopback HTTP API and refresh stream. `src/agent.ts` is a separate API client.
- `src/web` projects the same topic IDs into the map, next moves and path. A context draft is a preview, not a transcript edit or permission to run a task.

## Extending Plane

Model a change in terms of what the user can do and what an agent may propose. Test both the allowed transition and the denied one. Keep provider formats outside the domain. Add regression tests with fictional names, goals and thread IDs. Prefer small, named functions over explanatory source comments. Keep design rationale here.
