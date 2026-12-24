# Werkblick: Guide

Werkblick opens 3D files such as STEP, STL and 3MF, measures them and shows them at their best in pictures and presentations. It runs in the browser from your own webspace. Your files are never uploaded.

## Try it right away

The live version runs without installation: <https://wexit.github.io/werkblick/>

The interface is in English or German. The flag at the top right switches between them.

**Open demo model** on the start page loads a finished example with measurements, an angle, notes, colours and materials.

## On your own webspace

1. Download the file `werkblick-browser-….zip` of the [latest version](https://github.com/WEXiT/werkblick/releases/latest) and unpack it. If you build it yourself, the same files are in `dist\Browser`.
2. Upload the **contents** to a folder on your webspace with an FTP program, for example `werkblick`. Keep the subfolders `assets`, `demo` and `favicons`.
3. Open the address, for example `https://your-domain.com/werkblick/`.

PHP and a database are not needed. Double-clicking `index.html` is not enough, the page has to come from a web server.

**New version:** delete the `assets` folder on the webspace, upload everything again and reload the page with Ctrl+F5.

**Just for you:** anyone who knows the address can use the page. Your provider lets you set a password for the folder.

## Measuring

1. Click **Open** or drag the file into the window.
2. Choose a tool at the top or on the right, for example **Hole / length** or **Distance**.
3. Click in the model. The measurement stays in the model, all details appear on the right.

**Mouse** (key M) is the basic state: you turn and zoom the model and select parts without measuring. Esc always leads back there.

The hint above the model tells you at every step what to click next.

**Clicked the wrong thing?** Ctrl+Z or **Undo** takes back the last step.

| Tool | Key | Result |
| --- | --- | --- |
| Hole / length | E | Diameter, radius, depth, length, area, perimeter |
| Distance | D | Shortest and perpendicular distance, distance of axes and centres, ΔX/ΔY/ΔZ |
| Build a dimension | 8 | Distance between constructed places: hole centre, edge, wall, intersection, symmetry, see [below](#building-a-dimension) |
| Angle | W | Angle between the two clicked sides; the supplementary angle can be chosen on the right |
| Wall thickness | T | Thickness between two clicked, opposite faces |
| Size | B | Overall size, volume, surface area, centre of mass and, once a material is chosen, the mass |
| More: angle from 3 points | Q | Angle over three points |
| More: circle from 3 points | K | Circle through three points |
| More: sum | U | Length of a contour or total area, taken over with Enter |
| Origin: new coordinate system | J | See [below](#coordinate-system) |
| Origin: centre finder | Z | See [below](#centre-finder) |
| Origin: coordinate | P | X, Y, Z of a point |
| Section | S | Section through the model; you can measure on the cut surface |

Straight edges and arcs that run smoothly into each other are measured one by one, in STL and 3MF files too. Use “Sum” for the whole contour.

**Distance from an existing measurement:** click “Measure distance from here” on the right, then the second place.

**Distance in X, Y or Z only:** if the distance is slanted, the list on the right also offers “Only in X”, “Only in Y” and “Only in Z”.

**Delete a measurement:** right-click it in the model or in the list, then “Delete”. Or click it and press Del.

**Name a measurement:** enter a name in the list on the right, or right-click the label and choose **Give it a name**. The name appears in the model in front of the value, in the table and in the data sheet.

**Before the click:** pointing at a hole, an edge or a face already shows its size, for circles also the centre. Once the first place of a distance, an angle or a wall is chosen, the value to the place under the mouse is shown live.

**Points to catch:** with Distance, Coordinate, the 3-point tools and a new coordinate system, small orange squares show the points you can catch: corners, and in STL and 3MF files the points along curves as well. Where they would be too close together they appear as you zoom in. The first point chosen turns into a green square.

**Coordinates in the label:** a label shows only the value. For each measurement you can add the coordinates of its centre, or the parts of a distance along X, Y and Z: tick the box in the list on the right, or right-click the label.

**Move a measurement:** drag its label with the mouse. The dimension line follows: around the centre of a circle, or away from the measured points with extension lines. The label keeps its place on the part when you turn the view.

**Save:** above the list, as a table (CSV, for Excel) or as a picture (PNG).

## Building a dimension

**Build** (key 8) measures between places that cannot simply be clicked. On the right you choose **From** and **To**, or one of the usual pairs such as “Hole centre to wall”. The steps below show what to click next.

| Choice | Click | Counts as |
| --- | --- | --- |
| Centre | Hole, circle or edge | Centre of the hole or circle, middle of the edge |
| Point | A place | The corner or point itself |
| Edge | Straight edge | The whole line, also beyond its ends |
| Wall / face | Flat face | The whole plane |
| Intersection | Two edges or walls | Where the two meet, even outside the part |
| Symmetry | Two places | Exactly half way between the two |

- The distance is always measured at right angles: from a point to the wall, to the edge or to the axis.
- **Swap** exchanges From and To. Esc takes back the last click.
- Constructed places are shown in the model with thin lines. If two elements do not meet or run into each other, a message says why.

## Coordinate system

Files often have their origin somewhere in space. With **Origin > New coordinate system** (key J) you put it where you need it, the way it is done in metrology. Choose a method, then click the elements one after another. The panel on the right shows which step comes next.

| Method | Click | Result |
| --- | --- | --- |
| Plane, line, point (3-2-1) | Plane, edge, point | The plane sets Z and its zero, the line the X direction and Y zero, the point X zero |
| Plane, 2 points | Plane, two points or holes | The first point is the origin, X runs to the second one |
| 3 planes | Three faces | The first becomes XY, the second YZ, the origin is where all three meet |
| 2 lines | Two edges or hole axes | The first becomes X, the second points to Y, the origin is their intersection |
| 3 points | Three points or holes | Origin, a point on X, a point on the side of Y |
| 2 points | Two points or holes | Origin and X direction, Z stays as it is as far as possible |
| Only move the origin | One point | The axes keep their directions |
| Origin at the centre of the part | The part | The origin goes to the middle of the overall size |
| Align to a slanted part | The part | The axes follow the smallest box around the part |

- For points, a hole or a circle counts with its centre, a straight edge with its middle and a flat face with its centre. With the filter **Point** you hit corners exactly.
- Instead of a plane, 3-2-1 also takes a hole: its axis then becomes Z.
- **Origin exactly at the clicked point** leaves the origin at the point itself instead of moving it onto the plane and the line.
- Afterwards you can turn the coordinate system about its axes and move its origin by typed values.
- **Back to that of the file** restores the original one. Undo works too.

Coordinates, ΔX/ΔY/ΔZ, overall size, standard views, sections and the data sheet then follow your coordinate system. Moving parts and the room of the presentation stay with the axes of the file. The coordinate system is saved in the Werkblick file; other formats keep the coordinates of the original file.

## Centre finder

**Origin > Centre finder** (key Z), then click a part. A box with centre lines shows the middle, the coordinates are next to it. On the right you choose between the middle of the overall size, the centre of mass and the centre of the clicked hole or face. **File** above the model takes all parts of a file together. **Set origin here** makes it the origin.

## Section

**Section** (key S) cuts the part open, at first through the middle and with the open side towards you. Everything you need all the time is in the bar below the model:

- **X, Y, Z:** cut from the side, from the front or from above.
- **Slider, arrows, number:** move the section, roughly, step by step or to an exact position. **Middle** brings it back to the middle.
- **Side** shows the other half, **Straight view** looks straight at the cut surface.

On the right there is more:

- **Through hole, point:** click a hole and the section goes exactly through its centre, lengthways. Any other place works as well.
- **Along a face / Across an edge:** puts the section at the place you click.
- **Measure in it:** measure on the cut surface as anywhere else.
- **Show what is cut away like glass:** the removed half stays visible.
- **Hatch the cut surface:** as on technical drawings, neighbouring parts in different directions.
- **Cut at an angle:** tilts the section.
- The arrow at the top starts again from the beginning.

In the model you can drag the red arrow or one of the walls. To leave a part whole, right-click it and choose “Exclude from section”. If you switch the section off and on again, it is back where it was.

## Marking and colouring faces

**Mark** (key G): choose a tag on the right and click as many places as you like: faces, edges or single points. A click on the text in the model changes it, dragging moves it, a right click deletes the mark. The arrow comes from the side the mark was made from; if the place is on the far side at the moment, the arrow is dashed and pale. “New tag” creates tags of your own with any name and colour. A right click on a face or a text shows more commands.

**Colour** (key L): choose a colour above the model and click what it is for.

- **Face** colours the clicked face only.
- **Element** colours the whole connected body. This also works if an STL file contains several bodies.
- **All** colours the whole model.
- **Lasso** colours an area of your own, even in the middle of a face: click corner by corner around it, then double-click, press Enter or click the first corner. Backspace takes back the last corner, Esc cancels. What you see is coloured; with **Hidden parts too** the colour goes through the whole part.
- The **eraser** brings back the original colour, with the lasso too.

On the right there are also commands for giving every part a colour of its own and for going back to the original colours. A right click on a face offers colours as well.

## Photo and videos

**Photo / video** in the bar at the top has three tabs:

- **Photo:** saves the present view as a PNG in high resolution, with a transparent background if you like and with or without measurements.
- **360° video:** the part turns once about its vertical axis. It begins with the **current view**, just as you see it, or with the **whole part in the picture**. Format, quality and duration can be chosen. The video is compressed (usually MP4 with H.264) and made in the browser. Measurements, marks and notes can turn with it. A **logo** in a corner of your choice and a **text** at the bottom can be added. The background is that of the view; for white, switch on the white background under “Display”.
- **Measuring video:** starts with the whole part, goes close to one measurement, mark or note after another and ends with the whole part again. The one it is at is highlighted together with its faces and edges. You choose which of the three kinds appear, how long each one is shown and whether all are visible from the start, are added one by one or are shown singly. The part tilts gently to and fro so that its depth can be seen. Both the zoom and this movement can be switched off. The direction of view stays as it is, turns to how each place was seen when it was measured, or goes once all around. Hidden measurements are left out.

Videos need an address that begins with `https://`.

## Notes and saved views

**Note** (key N): click a place in the model, enter the text, press Enter. A click on the note changes it, a right click deletes it, dragging moves it. The arrow points to the place and comes from the side the note was made from.

**Save view** (key V or the menu “View”): remembers direction, zoom, section and hidden parts. On the right you can rename saved views and call them up again.

Tags are kept in the browser. Everything else is lost on closing unless you save a Werkblick file (see below). The opened file itself is never changed.

## View

| Action | How |
| --- | --- |
| Turn | Drag with the left mouse button |
| Move | Drag with the right or middle mouse button |
| Zoom | Mouse wheel |
| Fit | F |
| Align: straighten the present view | R |
| Align to a face or edge | Menu “Align”, then click a face or edge |
| Show the coordinate system in the part | C |
| Front, back, left, right, top, bottom, isometric | 1 to 7 |
| Hide selection, show selection only, show all | H, I, A |
| Undo | Ctrl+Z |
| Cancel | Esc |

On a touchscreen: one finger turns, two fingers zoom and move.

The question mark at the top right shows mouse and keys at a glance. A click on the logo opens the start page; your model stays open behind it. **Close all models** on the left closes everything at once and asks first if something has not been saved.

## Moving and turning parts

Several files often lie inside each other after opening. **Move** next to “Mouse” has two ways of dealing with that.

**Move** (key Y) pulls them apart:

- **Part** takes the part you take hold of, **File** all parts of the same file.
- Dragging the part moves it across the floor, dragging one of the three arrows moves it in that direction only. Dragging beside it turns the view as usual.
- The distances in X, Y and Z are shown at the top, where you can also type numbers. **Reset** puts the part back to its place in the file.

**Turn** (key O) tilts and turns parts about their middle:

- Click a part, then drag one of the three rings: red turns about X, green about Y, blue about Z. It turns in whole degrees and snaps lightly at 45°, 90° and so on.
- Dragging the part itself turns it about the vertical axis.
- Typing an **angle** at the top and clicking X, Y or Z turns exactly. A minus turns the other way.
- Several parts selected with Ctrl, or a whole **file**, turn together.

Measurements, marks, notes, colours and logos turn with the parts. Measurements between moved parts are calculated again. The new places are kept in the Werkblick file and in all other formats.

## Settings

At the top right: language, millimetres or inches, **diameter or radius** (default: diameter), 0 to 3 decimals, light or dark colour scheme.

## Presenting

The button **Present** opens everything on the right that makes the part look good. **Switch everything off** at the top removes materials, logos, room and light again.

**Technical or realistic:** the choice stays until you change it. Materials adapt; surfaces and light only work in “Realistic”.

**Material:** click a material, then the part. In the hint above the model you choose whether a click is for a single **face** or the whole **element**; **All** takes the whole model. Gold turns gold even if the part was red before. You can still dye it with “Colour” afterwards. “None” removes the material and brings back the colour from before. There are three groups: **metal**, **plastic** (PA, PA GF30, PA 12, PP, PE, PC, PC/ABS, ABS, POM, PVC, PTFE, PEEK, TPU, acrylic) and **others**. Named plastics come in their natural colour. Anodised aluminium, matt and glossy plastic, paint and 3D print keep the colour of the part. Glass and clear plastics always apply to the whole part.

**Surface:** polished, fine or coarse eroded, leather grain, brushed, ribbed or 3D print, for every material. “Size” makes the pattern finer or coarser. This is only a look, geometry and measurements stay the same.

**Room:** white, workshop, wooden floor or dark puts the part in the middle of a room with four walls. The walls in front are left out, so the part is never hidden and the other walls appear as you turn. “Stands on” decides which side is at the bottom.

**Light:** photo studio, daylight, dark or warm room, with a slider for turning the light. Once the picture is still, it becomes a little finer.

**Logo and text:** choose text or a picture (PNG, JPG, SVG, WebP) and click the place on the part. Then set width in millimetres, rotation, colour and font; drag it in the model to move it. **Engraving** makes it look recessed, the geometry does not change.

**Presentation:** the part turns slowly on the full screen, without menus and measurements. Logo and text of the 360° video appear here too. Esc ends it.

**Data sheet as PDF:** one A4 page with a large picture, three views with main dimensions, volume, weight and your measurements; with a great many measurements there is another page. You enter title, part number, company, logo and remark; the browser remembers company and logo.

## Werkblick file (.wkk): save with colours and measurements

“Save”, then **Save Werkblick file** (or Ctrl+S). The file contains the original model with measurements, coordinate system, colours, materials, logos and texts, notes, marks, views, section and light. Open it again to go on working; models that are open are closed then.

Other programs cannot read .wkk. The next section is for them.

## Saving in another format

Click “Save” next to “Open”, choose the format for other programs, save. Measurements, materials, logos and texts are not included. This also makes Werkblick a converter, for example from STEP to STL.

| Format | Contents |
| --- | --- |
| STEP | Exact faces, assembly, names, colours |
| IGES | Exact faces, colours, names without special characters |
| BREP | Exact faces, nothing else |
| 3MF, AMF, glTF, COLLADA, VRML 2.0 | Mesh, names, colours |
| OBJ | Mesh, names; colours at the vertices |
| 3DS | Mesh, colours, shortened names; large parts are split |
| PLY, OFF | One mesh with colours |
| STL | One mesh without colours and names, in millimetres |

- What is visible is saved, with the colours you have given. Section, measurements and notes are not part of it. Areas coloured with the lasso are missing in STEP, IGES and BREP, because only whole faces have a colour there.
- From STEP, IGES and BREP a finer mesh than the one on the screen is made for the mesh formats.
- Saving a mesh as STEP does not turn it into true CAD geometry: flat faces are merged, holes and curves remain small faces. This works for up to 60,000 faces.

## Accuracy

- **“exact”** (STEP, IGES, BREP): calculated from the CAD geometry.
- **“Mesh”** (STL, 3MF, OBJ and others): these files contain triangles only. Werkblick recognises planes, cylinders, cones and spheres in them. How accurate the result is depends on how finely the file was exported.
- The smallest rotated box and the area of a section are always approximations.
- STL files contain no unit. Werkblick reads the values as millimetres.
- Conical faces that run smoothly into curves in mesh files are not recognised as cones. “Circle from 3 points” helps there.

## If something does not work

| Problem | Solution |
| --- | --- |
| No 3D display | Update the graphics driver and switch on hardware acceleration in the browser. |
| Old version after uploading | Reload the page with Ctrl+F5. |
| Page stays empty | Check that the folder `assets` was uploaded completely and that the page comes from a web server. |

## Building it yourself

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 22 or later, CMake and the Visual Studio Build Tools with “Desktop development with C++”. The first script downloads the source code of Open CASCADE, the second one compiles it for the browser. Both are needed only once and take a while.

```powershell
rustup target add wasm32-unknown-unknown wasm32-unknown-emscripten
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-occt.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-browser-cad.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-browser.ps1
```

The result is in `dist\Browser`.

## The older Windows program

There is also a Windows program with a local server. It is no longer developed and there is no ready-made package. `scripts\build.ps1 -Test` tests it and builds the package `dist\Werkblick-Windows-x64.zip`; in there, `Install.cmd` installs it without administrator rights and `Uninstall.cmd` removes it. The program is not digitally signed, so Windows may block it.
