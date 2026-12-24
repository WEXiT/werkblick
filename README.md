# WERKBLICK

**3D-Dateien im Browser öffnen, exakt messen und präsentieren.** Ohne Installation, ohne Anmeldung, und deine Dateien verlassen den Rechner nicht.

**[Live-Version öffnen](https://wexit.github.io/werkblick/)** · [Neueste Version herunterladen](https://github.com/WEXiT/werkblick/releases/latest) · [Anleitung](docs/ANLEITUNG.md)

![WERKBLICK mit einer Baugruppe und Maßen](docs/werkblick.jpg)

## Was ist WERKBLICK?

WERKBLICK ist ein CAD-Viewer für alle, die ein Bauteil ansehen und nachmessen wollen, ohne ein CAD-Programm zu besitzen. Datei ins Fenster ziehen, Werkzeug wählen, Fläche oder Kante anklicken: Das Maß steht am Modell. Konstruieren kann man damit nicht.

Bei STEP, IGES und BREP rechnet der CAD-Kernel Open CASCADE mit der exakten Geometrie. Bei Netzen wie STL und 3MF erkennt WERKBLICK Bohrungen, Zylinder und ebene Flächen und misst an ihnen.

## Funktionen

- **Messen:** Bohrungen, Längen, Abstände, Winkel, Wandstärke zwischen zwei Flächen, Hüllmaß, Volumen, Oberfläche, Schwerpunkt und Masse
- **Ansehen:** Schnitte, Bauteile ausblenden, Ansicht nach Fläche oder Kante ausrichten
- **Bewegen:** mehrere Dateien laden, Teile verschieben und drehen
- **Beschriften:** Flächen markieren und einfärben, Notizen, eigene Logos und Texte auf dem Bauteil
- **Präsentieren:** realistische Materialien, Licht und Räume, Vorführmodus
- **Ausgeben:** Foto mit durchsichtigem Hintergrund, 360°-Video, Datenblatt als PDF

## Dateiformate

**Öffnen:** STEP, IGES, BREP, STL, OBJ, 3MF, AMF, PLY, OFF, glTF, COLLADA, 3DS, VRML 2.0

**Speichern:** STEP, IGES, BREP, STL, OBJ, 3MF, AMF, PLY, OFF, glTF, COLLADA, 3DS, VRML 2.0 und das eigene Format `.wkk`, das Maße, Farben und Notizen mit speichert

## Datenschutz

Gelesen und gerechnet wird im Browser auf deinem Rechner. Es gibt keinen Server, der Dateien annimmt, keine Konten und keine Auswertung der Nutzung. Der Webspace oder GitHub liefert nur die Seite selbst aus.

## Auf dem eigenen Webspace nutzen

1. Unter [Releases](https://github.com/WEXiT/werkblick/releases/latest) die Datei `werkblick-browser-….zip` herunterladen und entpacken.
2. Den Inhalt per FTP in einen Ordner auf dem Webspace laden.
3. Die Adresse öffnen.

PHP oder eine Datenbank sind nicht nötig. Nur ein Doppelklick auf `index.html` genügt nicht, die Seite muss von einem Webserver kommen.

## Aufbau

Die Oberfläche ist in TypeScript mit React und three.js geschrieben. Der Rechenkern ist in Rust geschrieben und läuft als WebAssembly im Browser.

| Ordner | Inhalt |
| --- | --- |
| `web` | Oberfläche |
| `crates/core` | Geometrie ohne CAD-Kernel: Import, Flächenerkennung, Schnitte, Export |
| `crates/occt`, `crates/cad` | Brücke zu Open CASCADE, exakte Messungen |
| `crates/measure` | Messfunktionen |
| `crates/wasm` | Rechenkern für den Browser |
| `crates/app` | Ältere Windows-Fassung mit lokalem Server, wird nicht mehr erweitert |
| `scripts` | Bauen und Verpacken |

Selbst bauen: siehe [Anleitung](docs/ANLEITUNG.md#selbst-bauen). Der Zweig `gh-pages` enthält die gebaute Live-Version.

## Lizenz

[MIT](LICENSE). Die Browser-Version enthält Open CASCADE Technology 8 (LGPL-2.1 mit Ausnahme), statisch gebunden in ein eigenes WebAssembly-Modul. Mit den Skripten in `scripts` lässt es sich mit einer geänderten Fassung der Bibliothek neu bauen. Alle Lizenztexte liegen der Version als `lizenzen.txt` bei.
