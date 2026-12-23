# Domain docs

What to read before exploring the code or changing its design. This repo is
single-context: one `CONTEXT.md`, one `docs/adr/`.

- **`CONTEXT.md`** at the repo root, the glossary.
- **`docs/adr/`**, one numbered file per decision: read the ones that touch the
  area you're about to work in.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal,
a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift
to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, either you're inventing
language the project doesn't use (reconsider) or there's a real gap (note it for
`/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than
silently overriding:

> _Contradicts ADR 0011 (WordPress is the record), but worth reopening because…_
