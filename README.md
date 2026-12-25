# FCC: Flow-Chart-to-C++

Draw a flowchart in [draw.io](https://www.drawio.com/) and FCC turns it into a
C++17 program. It can also compile the program with g++ and run it. Compiler
errors point back to the shape they came from.

![Open a sample, change a shape, and run the program](docs/demo.gif)

![A flowchart that uses every basic shape](docs/shapes.png)

FCC turns the second flowchart (`samples/shapes.drawio`) into:

```cpp
int main() {
    int n = 0;
    std::cin >> n;
    int sum = 0;
    int i = 1;
    while (i <= n) {
        if (i % 2 == 0) {
            sum += i;
        }
        i++;
    }
    std::cout << "Sum of even numbers: " << sum << '\n';
    if (sum > 20) {
        std::cout << "That is big" << '\n';
    } else {
        std::cout << "That is small" << '\n';
    }
    return 0;
}
```

## Status

| Part | State |
|---|---|
| Generator (`src/`): shapes → structured C++ (if/else, while, do-while, for) | done, 76 unit tests |
| Command line (`bin/fcc.js`): generate, `--compile`, `--run` | done |
| Samples (`samples/`): 11 flowcharts, compiled and run by `npm run check` | done |
| Tested with draw.io desktop 32.8 (Flatpak): it opens and renders the files, and its re-saved files give the same C++ | done |
| draw.io plugin (`plugin/`): side panel with the live code, notes of the diagram, and a compiler panel | done: tested against a stand-in browser, and checked in Chrome with draw.io 32.8.0 |
| Local helper (`helper/`): serves draw.io with the plugin, and compiles with g++ for it | done |
| Run button: the helper runs the program in a sandbox (`helper/sandbox.js`, [docs/RUN.md](docs/RUN.md)) | done: a test for every limit, on Linux x64 |
| Sub-programs: a page per function ([docs/FUNCTIONS.md](docs/FUNCTIONS.md)) | done |

## Draw in draw.io, with the panel

Current draw.io builds load their own plugins only, so the helper serves the
official draw.io web app itself, with the FCC plugin added:

```sh
npm run setup     # once: downloads draw.io 32.8.0 (52 MB) into vendor/, after checking its SHA-256
npm start         # serves it at http://127.0.0.1:8631/ and opens the browser
```

Open a `.drawio` file with **File ▸ Open From ▸ Device**, or draw a new
flowchart. On an empty page the panel also offers the flowcharts of
`samples/`: a click opens one as a new file (draw.io asks first when the open
file has unsaved changes), so **Save** in draw.io asks where to keep it.
The FCC panel is the column on the right:

![The FCC panel in draw.io](docs/panel.png)

- The **code** of the current page, with line numbers. A click on a line
  selects the shape it comes from, and a selected shape marks its line.
- **Notes of the diagram** under the code, for example when FCC declares a
  variable for you.
- The **compiler panel**, which opens and closes: what g++ said about the
  code. A click on a message selects the shape of that line and marks it:

  ![A compiler message, the shape it comes from selected, the line marked](docs/panel-error.png)
- **Compile** runs the compiler now. **Run** compiles the program and runs
  it once, with what is in the **input** box under the compiler panel; the
  **output** box shows what it wrote and how it ended. It runs in a sandbox
  (below), and only when Run is clicked. **Copy** copies the code. **Save**
  writes it as a `.cpp` file.
- **Compile on change** (on): the code is compiled after every change.
  **Autosave the .cpp** (off): the code is also written to a file after
  every change, as `out/<name of the diagram>.cpp`.
- **Hide** closes the panel. **Extras ▸ FCC panel**, or the **FCC** button at
  the right of the toolbar, brings it back. In the Sketch and Minimal themes
  the menu item is under **Diagram**.

The helper compiles, and it runs a program only for the Run button, in a
sandbox: bubblewrap with namespaces of its own (no network, no other
process, none of your files), a seccomp filter (one process, no sockets),
and limits of 5 s, 2 s of CPU, 256 MiB of memory and 64 KiB of output.
Where it cannot make that sandbox (not Linux, no `bwrap` or `prlimit`, no
user namespaces) it runs nothing and says why. The details and their tests
are in [docs/RUN.md](docs/RUN.md). It listens on `127.0.0.1` only, and it
compiles, runs or saves for the draw.io it serves only, so another web
page cannot use it.

The helper takes the code as one file. An `#include` names a header, not a
path (`<iostream>` or `<bits/stdc++.h>`, not `/etc/passwd` or `../x`), and it
is written out, not built through a macro. There is no conditional
compilation (`#if` and its kind, where `__has_include` lives) and no
`#pragma`; `#define`, `#undef`, `#error`, `#warning` and `#line` are taken.
Nor are the ways to reach a file without a directive: `_Pragma`, inline
assembler (`asm`, `__asm`, `__asm__`), and token pasting (`##`, `%:%:`),
which could build those names. A comment or a string may hold any of them.
After compiling, the helper looks at which files the compiler opened, so an
include that reached a file by another way than its text shows is not
compiled either. The command line compiles whatever it is given.

The helper also serves the sample flowcharts, read-only: the list at
`/fcc/samples/index.json` and each `samples/<name>.drawio` of that list, and
no other file of `samples/`.

Options of the helper: `--port N` (default 8631), `--save-dir DIR` (default
`out`). In the address, `?p=` loads draw.io without any plugin, and
`?p=<ids>` with other plugins of draw.io.

## Requirements

- Node.js 18 or newer. There are no npm dependencies.
- g++ with C++17 support, for `--compile`, `--run`, `npm run check` and the
  compiler panel of the plugin.
- For the Run button of the panel: Linux, with bubblewrap (`bwrap`, the
  package `bubblewrap`) and `prlimit` (util-linux). Where the system keeps
  user namespaces from ordinary programs (Ubuntu 23.10 and newer may, through
  AppArmor), the panel says that the sandbox cannot be made and runs nothing.
- draw.io, desktop or web, to draw the flowcharts. The plugin needs the draw.io
  web app, which `npm run setup` downloads once (internet, 52 MB).

## Usage of the command line

```sh
node bin/fcc.js samples/shapes.drawio                 # C++ on stdout
node bin/fcc.js samples/shapes.drawio -o shapes.cpp   # C++ to a file
node bin/fcc.js samples/shapes.drawio --compile       # g++ errors, by shape
echo 10 | node bin/fcc.js samples/shapes.drawio --run # compile and run
node bin/fcc.js file.drawio --list                    # pages of a file, and which are functions
node bin/fcc.js file.drawio --page 2                  # another page
```

Exit status: 0 on success, 1 if the diagram has an error or the C++ does not
compile, 2 for wrong usage.

## Drawing a flowchart

Use the **Flowchart** palette in draw.io, or the basic shapes in **General**.

| Shape | draw.io shapes | Write in it | C++ |
|---|---|---|---|
| Start / End | Start, Terminator, ellipse | `Start`, `End` | `int main() {` … `return 0;` |
| Process | Process, rectangle, Predefined Process, Document | C++ statements, one per line: `int sum = 0`, `sum += i` | copied, `;` added |
| Decision | Decision, rhombus | a condition: `i % 2 == 0` (a trailing `?` is fine) | `if` / `while` / `do … while` |
| Loop | Loop Limit, Preparation (hexagon), or a decision with an arrow back | a condition: `i <= n` | `while` / `for` |
| Input | Manual Input, Data, parallelogram | `input a, b` (or `read`, `enter`, `get`) | `std::cin >> a >> b;` |
| Output | Display, Data, parallelogram | `print "Sum = ", sum` (or `output`, `show`, `display`) | `std::cout << "Sum = " << sum << '\n';` |

- Label the two arrows that leave a decision **Yes** and **No**. `True`/`False`
  and `T`/`F` also work.
- FCC works out loops from the arrows. An arrow back to an earlier decision
  makes a `while` or `do … while`. An init box, a decision and a step box
  become a `for`.
- A variable that an input shape reads but no process box declares is declared
  for you, as `int`. It becomes `std::string` if the program compares it with
  text. To choose another type, put `double price` in a process box before the
  input.
- Text in a parallelogram that already starts with `cin`, `cout`, `printf` and
  the like is copied as C++.

### Sub-programs: a page per function

- A page whose Start shape holds a C++ signature, such as
  `int factorial(int n)`, is a function. Its End shape says what it gives
  back: `return result`. A `void` function ends in `End`.
- The page whose Start shape says `Start` is `main`. FCC declares every
  function at the top, so the pages may call each other in any order.
- Call a function from a **Predefined Process** shape (the rectangle with a
  double line at each side): `int f = factorial(n)`, or `stars(5)`.
- `samples/functions.drawio` has a page for `main` and one for each of two
  functions. The rules and the reasons are in
  [docs/FUNCTIONS.md](docs/FUNCTIONS.md).
- draw.io files saved compressed or uncompressed both work.

## Tests

```sh
npm test                 # unit tests (node --test): the generator, the command line, the helper, the panel of the plugin
npm run check            # generate, compile with g++ and run every sample
npm run samples          # rebuild the samples from tools/build-samples.js
npm run shapes           # rebuild samples/shapes.drawio (all basic shapes)
```

The tests of the panel (`test/plugin.test.js`) run the plugin exactly as the
helper serves it, against a stand-in for draw.io's editor and for the browser
(`test/fake-browser.js`): the code of the page, clicks and selection, the
waits before a read and before a compile, both toggles, hide and show, save,
copy, the width, and what is said when the helper is missing or refuses.
Nothing is laid out there, so the look is still checked in a browser (below).

To check a sample in the real draw.io desktop app (Flatpak):

```sh
flatpak run com.jgraph.drawio.desktop -x -f png -o shapes.png samples/shapes.drawio
```

To check the plugin in a browser: `npm start`, open the address it prints,
and open `samples/shapes.drawio` (File ▸ Open From ▸ Device). The panel must
show exactly `samples/shapes.expected.cpp`, and the compiler panel must say
`no errors, no warnings`.

## Known limits

- A `for` loop that FCC builds declares its counter inside the loop. To use the
  counter after the loop, declare it in a process box before the init box.
- A function is a page, and a program is one file: no overloading, no
  global variables, no functions from another `.drawio` file
  ([docs/FUNCTIONS.md](docs/FUNCTIONS.md)).
- The XML reader for Node (`src/xml.js`) is small and lenient. It accepts some
  malformed files that a strict parser would reject.
- The plugin works in the draw.io that the helper serves. app.diagrams.net and
  the desktop app load their own plugins only, so there is no panel in them.
- The panel was checked with draw.io 32.8.0 in Chrome and Firefox, in the
  Classic, Sketch and Minimal themes. Safari was not tried. With `?offline=1`
  in the address draw.io loads no plugins, so there is no panel.
- The tests of the panel lay nothing out. The look, the themes and the place
  of the panel in the real draw.io are checked in a browser only.

## License

FCC is under the [MIT License](LICENSE). This repository contains no
third-party code and has no npm dependencies.

- **draw.io** is not part of this repository: `npm run setup` downloads it from
  its own release page into `vendor/`. Its code is under Apache-2.0. Its icons,
  stencils and templates have
  [extra terms](https://github.com/jgraph/drawio#license): they may not be used
  in Atlassian products or distributed through the Atlassian marketplace. If you
  pass on a copy of `vendor/`, those licences go with it.
- **FCC is an independent project.** It is not affiliated with or endorsed by
  draw.io, which is a registered trademark of its owner.

## Contributors

FCC was built by AI models, directed by the project owner.

- **[AbduSami-bK](https://github.com/AbduSami-bK)**: idea, design and direction.
- **GLM 5.4 Max (Z.ai), in ZCode**: the implementation: the generator, the command
  line, the samples and the tests. Also the helper (the download of draw.io
  with its checksum, the server) and the draw.io plugin.
- **Claude Opus 5.5 (Anthropic), in Claude Code**: the review. Also the fixes:
  compressed draw.io files, the shape names of the draw.io Flowchart palette,
  and page names in the header comment. Also the all-shapes sample, the test
  against the real draw.io desktop app, and this README.

The details are in [CONTRIBUTORS.md](CONTRIBUTORS.md), [HANDOFF.md](HANDOFF.md)
(GLM's design log) and [REVIEW.md](REVIEW.md) (the review).
