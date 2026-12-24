<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/werkblick-dark.svg">
    <img src="docs/logo/werkblick-light.svg" alt="WERKBLICK" height="56">
  </picture>
</h1>

**Open 3D files in the browser, measure them exactly and present them.** No installation, no sign-up, and your files never leave your computer.

**[Open the live version](https://wexit.github.io/werkblick/)** · [Download the latest version](https://github.com/WEXiT/werkblick/releases/latest) · [Guide](docs/GUIDE.md)

https://github.com/user-attachments/assets/5a767f84-2bcc-47b9-98bb-c3b038aaf4fd

![WERKBLICK with an assembly and measurements](docs/werkblick.jpg)

## What is WERKBLICK?

WERKBLICK is a CAD viewer for everyone who wants to look at a part and measure it without owning a CAD program. Drag a file into the window, choose a tool, click a face or an edge: the measurement appears on the model. It is not made for designing parts.

For STEP, IGES and BREP, the CAD kernel Open CASCADE calculates with the exact geometry. In meshes such as STL and 3MF, WERKBLICK recognises holes, cylinders and flat faces and measures them.

The interface is available in English and German. **Open demo model** on the start page shows a finished example.

## Features

- **Measure:** holes, lengths, distances, angles, wall thickness between two faces, overall size, volume, surface area, centre of mass and mass; corner points to catch, live values under the mouse, dimensions that follow their label; measurements can be given names
- **Build dimensions:** from hole centre, edge, wall, intersection or symmetry to any other of these
- **Coordinate systems:** set your own from plane, line and point (3-2-1), three planes, two lines, points or holes; all coordinates follow
- **Centre finder:** shows the middle of a part, its centre of mass and the centre of a hole
- **Section:** through holes, along faces or at any angle, hatched, with the removed half as if made of glass
- **View:** hiding parts, aligning the view to a face or edge
- **Move:** load several files, move and turn parts
- **Annotate:** mark and colour faces, notes, your own logos and texts on the part
- **Present:** realistic materials, light and rooms with four walls, presentation mode
- **Export:** photo with a transparent background, 360° video, video that shows the measurements one after another, data sheet as PDF

## File formats

**Open:** STEP, IGES, BREP, STL, OBJ, 3MF, AMF, PLY, OFF, glTF, COLLADA, 3DS, VRML 2.0

**Save:** STEP, IGES, BREP, STL, OBJ, 3MF, AMF, PLY, OFF, glTF, COLLADA, 3DS, VRML 2.0 and its own format `.wkk`, which keeps measurements, colours and notes

## Privacy

Everything is read and calculated in the browser on your computer. There is no server that receives files, there are no accounts and no usage tracking. The webspace or GitHub only delivers the page itself.

## Use it on your own webspace

1. Download `werkblick-browser-….zip` from [Releases](https://github.com/WEXiT/werkblick/releases/latest) and unpack it.
2. Upload the contents to a folder on your webspace by FTP.
3. Open the address.

PHP or a database are not needed. Double-clicking `index.html` is not enough, the page has to come from a web server.

## Structure

The interface is written in TypeScript with React and three.js. The calculation core is written in Rust and runs in the browser as WebAssembly.

| Folder | Contents |
| --- | --- |
| `web` | Interface |
| `crates/core` | Geometry without a CAD kernel: import, recognition of faces, sections, export |
| `crates/occt`, `crates/cad` | Bridge to Open CASCADE, exact measurements |
| `crates/measure` | Measuring functions |
| `crates/wasm` | Calculation core for the browser |
| `crates/app` | Older Windows version with a local server, no longer developed |
| `scripts` | Building and packaging |

To build it yourself, see the [guide](docs/GUIDE.md#building-it-yourself). The branch `gh-pages` contains the built live version.

## Licence

[MIT](LICENSE). The browser version contains Open CASCADE Technology 8 (LGPL-2.1 with exception), statically linked into a WebAssembly module of its own. With the scripts in `scripts` it can be rebuilt with a modified version of the library. All licence texts come with this version as `licenses.txt`; the info menu lists every library with its licence.
