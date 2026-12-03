# BrailleCraft

## Elevator pitch

Tactile signage lets blind and low-vision students find a room without asking. BrailleCraft turns a typed sign into real braille and a 3D-printable plaque, and gives a class a checklist that names who designs, prints, checks and mounts each sign.

## Inspiration

A blind or low-vision student should be able to find a room without asking someone. A tactile sign has to get four things right at once. It needs correct contracted braille, dot dimensions a finger can read, a plate that can be printed, and a check by a person who reads braille before it is mounted. BrailleCraft brings the first three into one browser tab and writes the fourth into a handoff sheet, so a class can make a whole hallway of signs as one volunteer print job.

## What it does

BrailleCraft is a tactile signage studio that runs entirely in the browser. It has no build step, no dependencies and no network calls, and a strict Content Security Policy blocks every outside request.

- **Translation.** Type text and get Unified English Braille in Grade 1 or in the implemented core Grade 2 subset. The subset covers the 23 alphabetic wordsigns, the five strong wordsigns and the twelve strong groupsigns, plus the capital, numeric and grade 1 indicators. Every cell records the text it came from and the rule that produced it, and the inspector shows both when a cell is hovered or tapped.
- **A visible Grade 2 saving.** The Grade 2 Showcase preset loads the line "Knowledge Is Power". Grade 1 spells it in 21 cells. Grade 2 writes it in 11, because knowledge becomes one whole-word sign and the letters ow and er each become one groupsign. That saves 10 cells, or 47.6 percent, and the plaque narrows from about 152 mm to about 90 mm wide. The preset's chip and the Saved counter both take the figure from the encoder when the page runs.
- **Tactile geometry.** Dots are laid out with a 1.5 mm base, a 0.6 mm height, 2.34 mm between dots in a cell, 6.2 mm between cells and 10.0 mm between lines. The page draws a blueprint and a shaded relief view that can be tilted by dragging. One click downloads a watertight STL for a slicer and an SVG drawn at true millimetre scale.
- **Mounting marks.** The STL is a solid plate with raised dots. Mounting locations appear as drill guides in the SVG and the preview, to be drilled after printing.
- **Community kit.** Three starter packs, a classroom hallway, a science wing and a community center, turn several signs into one print job. The Classroom hallway pack holds six signs, with Restroom printed twice. The kit packs them as 7 plates on one 220 by 220 mm bed and estimates about 58.8 g of PLA from the mesh volume. A handoff sheet lists every sign's braille, plate size and dot count, and names who designs, prints, checks by touch and mounts. Study cards let sighted classmates learn the braille they are putting on the wall.
- **Perkins chord trainer.** F, D and S press dots 1, 2 and 3. J, K and L press dots 4, 5 and 6. A cell commits when every key comes up, as on a real brailler. Four lessons move from the home row to real classroom signs.
- **Self-tests in the page.** A button in the page reruns 35 checks, from braille vectors and dot spacing to STL watertightness and the kit batch.

## How we built it

BrailleCraft is plain HTML, CSS and JavaScript modules. The braille encoder, the geometry module, the kit builder and the Perkins trainer are separate modules with no dependencies. The page loads only its own script files, with no inline script, under a strict Content Security Policy.

The encoder finds the longest matching sign at each position in a word and stores the source text and the rule name beside every cell it emits. The geometry module builds the STL from one shared pool of vertices, so every edge is shared by exactly two triangles and the mesh has a positive volume. The same layout code feeds the blueprint, the relief view and both downloads, so what is inspected on screen is what gets printed.

The Node test suite holds 647 tests. A headless Chrome audit adds 94 checks at 1440 by 900, 768 by 1024 and 390 by 844. It clicks every tab, preset, toggle and export and confirms zero console errors, zero external requests and no horizontal overflow. The 35 in-page self-tests run the same invariants as the Node suite inside the page.

## Challenges we ran into

- **Scoping Grade 2.** The implemented core subset covers the alphabetic wordsigns, the strong wordsigns and the strong groupsigns. The rest of the code is not implemented, and the page and the README say so instead of claiming complete transcription. Every cell carries the rule that produced it, so a reader can check the output instead of trusting it.
- **Capital letters.** An all-capital word of two or more letters needs a two-cell capitals indicator in both grades, and the encoder applies whole-word alphabetic signs only to lowercase and title-case words. Short all-capital signs such as EXIT STAIRWELL B therefore save few cells in Grade 2. The showcase preset is written in title case so that the saving is large enough to see.
- **Mounting.** The project chose drill guides in the SVG and a solid plate in the STL over pre-cut holes. The handoff sheet and the page both say to drill the guides after printing.

## Accomplishments that we're proud of

- 647 tests pass, and the in-page self-tests rerun the same invariants for anyone who clicks the button.
- The STL export is checked for watertightness, so a slicer receives a closed solid.
- The Grade 2 Showcase makes the saving from contracted braille visible in one click, with a figure the page measures rather than quotes.
- The Community kit turns a hallway of signs into one print job, with a braille reader named in the checklist.

## What we learned

A tool that produces braille has to be honest about what it does not check. Matching dot dimensions do not certify a complete transcription or an installed sign. Recording the rule behind every cell, stating the limits of the subset, and naming a braille reader as the person who checks each sign matter more than a compliance claim.

## What's next for BrailleCraft

The rest of the Grade 2 code, a printed plaque checked by a braille reader, and more sign packs for the Community kit.

## Built with

HTML, CSS, JavaScript modules, SVG, canvas, the Node.js test runner and a headless Chrome audit. BrailleCraft has no runtime dependencies.

AI disclosure. AI coding assistants helped write the code, tests and documentation under Aariv Patel's direction, including Devin SWE-2 and Claude through T3 Code. The Mistral Vibe coding agent added the Grade 2 Showcase preset, its tests and this document in December 2026. Every braille rule, dimension and figure stated here is checked by the test suite or measured by the page.
