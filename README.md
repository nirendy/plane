# Plane

A live question map for conversations with an agent. Follow a tangent, keep the decisions and return to your original goal without rereading the whole thread.

Plane is a local prototype. Start with an offline draft, or link one conversation in [T3 Code](https://github.com/pingdotgg/t3code). Linked sessions use the existing agent, provider and permissions. Plane does not index your files or automatically import transcripts.

## Run

Use [Bun](https://bun.sh/) 1.3.14. From this checkout:

```sh
bun start
```

Open <http://127.0.0.1:47371>. Create a draft, add a question, then park a tangent with a condition for returning. Browsing a path does not change the agent's focus. **Needs you** collects questions that require a human answer. Coverage tracks which requirements have a topic, not whether you have met your goal.

For linked sessions, use a running local T3 installation with `t3 thread list` and `t3 thread send --wait --output-schema`. Set `PLANE_PROJECT` to the absolute path of the T3 project before starting Plane. For agent handoffs, make `plane-agent` available on the agent's PATH, for example:

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/src/agent.ts" "$HOME/.local/bin/plane-agent"
```

## Privacy

Run only on a trusted machine. The loopback API has no authentication. Do not expose or forward it to other users. Session maps, history and undo data are unencrypted in `~/.local/share/plane/maps.sqlite`. Use one server per data directory. Set `PLANE_HOME` to use a separate directory outside the checkout. A linked question can send map content to your model provider. Treat exports, copied handoffs and logs as private. Never include real conversations in issues or fixtures.

[Usage, steering and handoffs](docs/guide.md) · [Architecture](docs/architecture.md)

## Verify

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
bun run lint
bun run test
```

The tests use synthetic data, temporary databases and simulated agent replies. They do not verify a live model or browser rendering.
