# Changelog

## Unreleased

- A file with function pages whose first page cannot be read is generated
  from its other pages, with a warning, instead of failing.
- A function page with an `auto` return type is an error on its Start shape:
  the program it gave did not compile.
- In the panel, an empty page of a file with function pages shows the
  program of the other pages.

## 0.2.0 (2026-12-25)

- **The FCC panel in draw.io**: the C++ of the page as you draw, notes of the
  diagram, and g++'s errors and warnings on the shapes they come from.
  `npm run setup` once, then `npm start`.
- **Run button**: compiles the program and runs it with your input, in a
  sandbox without network or access to your files, under limits of time,
  memory and output (Linux with bubblewrap; [docs/RUN.md](docs/RUN.md)).
- **Functions**: a page per function, called from a Predefined Process shape
  ([docs/FUNCTIONS.md](docs/FUNCTIONS.md)).
- **Samples** offered on an empty page.
- The panel works in draw.io's Classic, Sketch and Minimal themes, light and dark.
- The helper refuses code that would make the compiler read other files.
- Tests on every push, with Node 18 and 22.

## 0.1.0 (2026-12-13)

- The generator (draw.io flowcharts to structured C++17), the command line
  `fcc`, and the sample suite.
