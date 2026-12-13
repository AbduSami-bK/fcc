# FCC: Flow-Chart-to-C++

Draw a flowchart in [draw.io](https://www.drawio.com/) and FCC turns it into a
C++17 program. It can also compile the program with g++ and run it. Compiler
errors point back to the shape they came from.

![A flowchart that uses every basic shape](docs/shapes.png)

FCC turns that flowchart (`samples/shapes.drawio`) into:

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
| Generator (`src/`): shapes → structured C++ (if/else, while, do-while, for) | done, 57 unit tests |
| Command line (`bin/fcc.js`): generate, `--compile`, `--run` | done |
| Samples (`samples/`): 10 flowcharts, compiled and run by `npm run check` | done |
| Tested with draw.io desktop 32.8 (Flatpak): it opens and renders the files, and its re-saved files give the same C++ | done |
| draw.io plugin (side panel with live code and a compiler panel) | planned |
| Local helper (g++ service for the plugin) | planned |

The plugin is still to come because current draw.io builds only load their own
built-in plugins. A custom plugin needs a self-hosted draw.io. A VS Code
extension that embeds the draw.io editor is another option. Until then, draw in
draw.io, save, and run `fcc` on the file.

## Requirements

- Node.js 18 or newer. There are no npm dependencies.
- g++ with C++17 support, for `--compile`, `--run` and `npm run check`.
- draw.io, desktop or web, to draw the flowcharts.

## Usage

```sh
node bin/fcc.js samples/shapes.drawio                 # C++ on stdout
node bin/fcc.js samples/shapes.drawio -o shapes.cpp   # C++ to a file
node bin/fcc.js samples/shapes.drawio --compile       # g++ errors, by shape
echo 10 | node bin/fcc.js samples/shapes.drawio --run # compile and run
node bin/fcc.js file.drawio --list                    # pages of a file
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
- draw.io files saved compressed or uncompressed both work.

## Tests

```sh
npm test                 # unit tests (node --test)
npm run check            # generate, compile with g++ and run every sample
npm run samples          # rebuild the samples from tools/build-samples.js
npm run shapes           # rebuild samples/shapes.drawio (all basic shapes)
```

To check a sample in the real draw.io desktop app (Flatpak):

```sh
flatpak run com.jgraph.drawio.desktop -x -f png -o shapes.png samples/shapes.drawio
```

## Known limits

- A `for` loop that FCC builds declares its counter inside the loop. To use the
  counter after the loop, declare it in a process box before the init box.
- One function, `main`, per page. There are no sub-programs yet.
- The XML reader for Node (`src/xml.js`) is small and lenient. It accepts some
  malformed files that a strict parser would reject.

## Contributors

FCC was built by AI models, directed by the project owner.

- **[AbduSami-bK](https://github.com/AbduSami-bK)**: idea, design and direction.
- **GLM (Z.ai), in ZCode**: the implementation: the generator, the command
  line, the samples and the tests.
- **Claude Opus 5.5 (Anthropic), in Claude Code**: the review. Also the fixes:
  compressed draw.io files, the shape names of the draw.io Flowchart palette,
  and page names in the header comment. Also the all-shapes sample, the test
  against the real draw.io desktop app, and this README.

The details are in [CONTRIBUTORS.md](CONTRIBUTORS.md), [HANDOFF.md](HANDOFF.md)
(GLM's design log) and [REVIEW.md](REVIEW.md) (the review).
