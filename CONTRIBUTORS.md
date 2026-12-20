# Contributors

| Who | Role | What |
|---|---|---|
| [AbduSami-bK](https://github.com/AbduSami-bK) | Owner | The idea: a flowchart-to-C++ tool for learners, first as a standalone drag-and-drop IDE, then as a draw.io (or VS Code) plugin. Design and direction. |
| GLM 5.4 Max (Z.ai), in ZCode | Implementer | Design log (`HANDOFF.md`), the XML reader, label language, flow graph, loop structuring with dominators, C++ generator, CLI, g++ wrapper, nine samples, unit tests. On 2026-12-19 (`glm/helper-plugin`): the local helper (ZIP reader, download of draw.io 32.8.0 with its checksum checked, the server) and the draw.io plugin (the side panel with the code, the compiler panel, the toggles), with their unit tests and the check in a browser. |
| Claude Opus 5.5 (Anthropic), in Claude Code | Reviewer, release | Review (`REVIEW.md`). Fixes for compressed files, Flowchart palette shape names and page-name injection. The all-shapes sample, the test against draw.io desktop, the README. |

Commits are authored by the owner's account. Commits made by Claude carry a
`Co-Authored-By: Claude` trailer.
