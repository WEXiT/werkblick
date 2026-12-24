# Werkblick: Anleitung

Werkblick öffnet 3D-Dateien wie STEP, STL und 3MF, misst sie und setzt sie für Bilder und Vorführungen in Szene. Es läuft auf deinem eigenen Webspace im Browser oder als Programm unter Windows. Deine Dateien werden dabei nie hochgeladen.

## Sofort ausprobieren

Die Live-Version läuft ohne Installation: <https://wexit.github.io/werkblick/>

## Auf dem eigenen Webspace

1. Die Datei `werkblick-browser-….zip` von der [neuesten Version](https://github.com/WEXiT/werkblick/releases/latest) laden und entpacken. Wer selbst baut, findet dieselben Dateien in `dist\Browser`.
2. Den **Inhalt** mit einem FTP-Programm in einen Ordner auf dem Webspace laden, zum Beispiel `werkblick`. Der Unterordner `assets` muss erhalten bleiben.
3. Die Adresse öffnen, zum Beispiel `https://deine-domain.de/werkblick/`.

PHP und Datenbank sind nicht nötig. Ein Doppelklick auf `index.html` genügt nicht, die Seite muss von einem Webserver kommen.

**Neue Version:** den Ordner `assets` auf dem Webspace löschen, dann alles neu hochladen und die Seite mit Strg+F5 neu laden.

**Nur für dich:** Wer die Adresse kennt, kann die Seite nutzen. Einen Passwortschutz für den Ordner richtest du bei deinem Anbieter ein.

## Voraussetzungen für das Windows-Programm

Das Windows-Programm ist auf einem älteren Stand und wird nicht mehr erweitert. Neues gibt es nur in der Fassung für den Browser. Ein fertiges Paket wird hier nicht angeboten, du kannst es [selbst bauen](#selbst-bauen).

- Windows 10 oder 11, 64 Bit
- Microsoft Edge (in Windows enthalten) oder ein anderer aktueller Browser für das Fenster
- Smart App Control muss ausgeschaltet sein. Das Programm ist nicht digital signiert und wird sonst blockiert.

## Windows-Programm installieren

1. Das selbst gebaute Paket `dist\Werkblick-Windows-x64.zip` mit Rechtsklick und „Alle extrahieren“ entpacken.
2. Im entpackten Ordner `Installieren.cmd` doppelklicken. Administratorrechte sind nicht nötig.
3. Werkblick über das Startmenü oder das Desktopsymbol starten.

Meldet Windows „Der Computer wurde durch Windows geschützt“, liegt das an der fehlenden Signatur. „Weitere Informationen“ und dann „Trotzdem ausführen“ startet die Installation.

**Ohne Installation:** `werkblick.exe` direkt aus dem entpackten Ordner starten. Die DLL-Dateien müssen daneben liegen bleiben.

**Dateien per Doppelklick öffnen:** Datei mit der rechten Maustaste anklicken, „Öffnen mit“, „Andere App auswählen“, Werkblick wählen und „Immer“ anklicken.

**Entfernen:** `Deinstallieren.cmd` ausführen. Zwischengespeicherte Modelle liegen in `%LOCALAPPDATA%\Werkblick`; diesen Ordner kannst du löschen.

## Messen

1. **Öffnen** anklicken oder die Datei ins Fenster ziehen.
2. Oben oder rechts ein Werkzeug wählen, zum Beispiel **Loch / Länge** oder **Abstand**.
3. Im Modell anklicken. Das Maß bleibt im Modell stehen, rechts erscheinen alle Einzelheiten.

**Maus** (Taste M) ist der Grundzustand: Du drehst und zoomst das Modell und wählst Bauteile aus, ohne zu messen. Esc führt immer dorthin zurück.

Der Hinweis über dem Modell sagt dir bei jedem Schritt, was als Nächstes anzuklicken ist.

**Verklickt?** Strg+Z oder **Rückgängig** nimmt den letzten Schritt zurück.

| Werkzeug | Taste | Ergebnis |
| --- | --- | --- |
| Loch / Länge | E | Durchmesser, Radius, Tiefe, Länge, Fläche, Umfang |
| Abstand | D | Kürzester und senkrechter Abstand, Achs- und Mittelpunktabstand, ΔX/ΔY/ΔZ |
| Winkel | W | Winkel zwischen den beiden angeklickten Seiten; rechts lässt sich auf den Ergänzungswinkel umschalten |
| Wandstärke | T | Dicke zwischen zwei angeklickten, gegenüberliegenden Flächen |
| Größe | B | Hüllmaß, Volumen, Oberfläche, Schwerpunkt und nach Wahl des Materials die Masse |
| Mehr: Winkel 3 Punkte | Q | Winkel über drei Punkte |
| Mehr: Kreis 3 Punkte | K | Kreis durch drei Punkte |
| Mehr: Koordinate | P | X, Y, Z eines Punktes |
| Mehr: Summe | U | Konturlänge oder Gesamtfläche, mit Enter übernehmen |
| Schnitt | S | Schnitt durch das Modell; auf der Schnittfläche lässt sich messen |

Gerade Kanten und Bögen, die glatt ineinander übergehen, werden auch in STL- und 3MF-Dateien einzeln gemessen. Für die ganze Kontur nimmst du „Summe“.

**Abstand von einem Maß aus:** Beim Maß rechts „Abstand von hier messen“ anklicken, dann die zweite Stelle.

**Abstand nur in X, Y oder Z:** Liegt der Abstand schräg, bietet die Liste rechts auch „Nur in X“, „Nur in Y“ und „Nur in Z“ an.

**Maß löschen:** Rechtsklick auf das Maß im Modell oder in der Liste, dann „Löschen“. Alternativ anklicken und Entf drücken.

**Maß verschieben:** Das Etikett mit der Maus ziehen.

**Speichern:** Über der Liste als Tabelle (CSV, für Excel) oder als Bild (PNG).

## Schnitt

„Schnitt“ (Taste S) zeigt um das Modell drei durchsichtige Wände für X, Y und Z.

- **Verschieben:** die Wand oder den roten Pfeil ziehen. Genauer geht es rechts mit Regler, Pfeiltasten oder Zahl.
- **Andere Ebene:** eine andere Wand anklicken oder gleich ziehen. Es schneidet immer eine Wand.
- **Andere Seite zeigen:** auf die Pfeilspitze klicken.
- **An Fläche / Quer zu Kante:** legt den Schnitt an die Stelle, die du im Modell anklickst.
- **Teil ganz lassen:** Rechtsklick auf ein Bauteil, „Vom Schnitt ausnehmen“.
- **Drehen des Modells:** auf dem Modell oder neben den Wänden ziehen.

## Flächen markieren und einfärben

**Markieren** (Taste G): rechts einen Tag wählen und beliebig oft an beliebige Stellen klicken: auf Flächen, Kanten oder einzelne Punkte. Ein Klick auf den Text im Modell ändert ihn, Ziehen verschiebt ihn, ein Rechtsklick löscht die Markierung. Der Pfeil kommt von der Seite, von der aus markiert wurde; liegt die Stelle gerade auf der Rückseite, ist er gestrichelt und blass. Mit „Neuer Tag“ legst du eigene Tags an; Name und Farbe sind frei. Rechtsklick auf eine Fläche oder einen Text zeigt weitere Befehle.

**Farbe** (Taste L): über dem Modell eine Farbe wählen und anklicken, was sie bekommen soll.

- **Fläche** färbt nur die angeklickte Fläche.
- **Element** färbt den ganzen zusammenhängenden Körper. Das klappt auch, wenn eine STL-Datei mehrere Körper enthält.
- **Alles** färbt das ganze Modell.
- **Lasso** färbt einen eigenen Bereich, auch mitten in einer Fläche: Ecke für Ecke um den Bereich klicken, dann doppelklicken, die Eingabetaste drücken oder auf die erste Ecke klicken. Rücktaste nimmt die letzte Ecke zurück, Esc bricht ab. Eingefärbt wird, was du siehst; mit **Auch Verdecktes** geht die Farbe durch das ganze Bauteil.
- **Radiergummi** holt die ursprüngliche Farbe zurück, auch mit dem Lasso.

Rechts gibt es außerdem „Jedes Bauteil in eigener Farbe“ und „Alles auf Originalfarben“. Auch ein Rechtsklick auf eine Fläche bietet Farben an.

## Foto und 360°-Video

**Foto / Video** in der Leiste oben:

- **Foto:** speichert die aktuelle Ansicht als PNG in hoher Auflösung, auf Wunsch mit transparentem Hintergrund und mit oder ohne Maße.
- **360°-Video:** Das Bauteil dreht sich einmal um seine senkrechte Achse, ausgehend von der aktuellen Ansicht. Format, Qualität und Dauer sind wählbar. Das Video ist komprimiert (meist MP4 mit H.264) und wird im Browser erstellt. Mit **Maße und Texte zeigen** drehen sich Maße, Markierungen und Notizen mit. Dazu passen ein **Logo** in einer Ecke deiner Wahl und ein **Text** am unteren Rand. Den Hintergrund bestimmt die Ansicht; für Weiß unter „Darstellung“ den weißen Hintergrund einschalten.

Für Videos muss die Adresse mit `https://` beginnen.

## Notizen und Ansichten speichern

**Notiz** (Taste N): Stelle im Modell anklicken, Text eingeben, Enter. Klick auf die Notiz ändert sie, Rechtsklick löscht sie, Ziehen verschiebt sie. Der Pfeil zeigt auf die Stelle und kommt von der Seite, von der aus sie notiert wurde.

**Ansicht speichern** (Taste V oder Menü „Ansicht“): merkt sich Blickrichtung, Zoom, Schnitt und ausgeblendete Teile. Rechts unter „Gespeicherte Ansichten“ kannst du sie umbenennen und wieder aufrufen.

Tags bleiben im Browser gespeichert. Alles andere geht beim Schließen verloren, wenn du es nicht als Werkblick-Datei speicherst (siehe unten). Die geöffnete Datei selbst wird nie verändert.

## Ansicht

| Aktion | Bedienung |
| --- | --- |
| Drehen | Linke Maustaste ziehen |
| Verschieben | Rechte oder mittlere Maustaste ziehen |
| Zoomen | Mausrad |
| Einpassen | F |
| Ausrichten: aktuelle Ansicht gerade drehen | R |
| Ausrichten nach Fläche oder Kante | Menü „Ausrichten“, dann Fläche oder Kante anklicken |
| Koordinatensystem im Bauteil zeigen | C |
| Vorn, hinten, links, rechts, oben, unten, isometrisch | 1 bis 7 |
| Auswahl ausblenden, nur Auswahl zeigen, alles zeigen | H, I, A |
| Rückgängig | Strg+Z |
| Abbrechen | Esc |

Auf einem Touchscreen: ein Finger dreht, zwei Finger zoomen und verschieben.

Das Fragezeichen oben rechts zeigt Maus und Tasten im Überblick.

Unter **Ansicht** lässt sich das Bauteil auch nach einer Fläche oder Kante ausrichten und um 90° oder 180° drehen. Unter **Darstellung** gibt es einen weißen Hintergrund, zum Beispiel für Bilder.

## Teile verschieben und drehen

Mehrere Dateien liegen nach dem Öffnen oft ineinander. Unter **Verschieben** neben „Maus“ gibt es zwei Möglichkeiten.

**Verschieben** (Taste Y) zieht sie auseinander:

- **Teil** nimmt das angefasste Bauteil, **Datei** alle Teile derselben Datei.
- Ziehen am Bauteil bewegt es über den Boden, Ziehen an einem der drei Pfeile nur in diese Richtung. Daneben ziehen dreht wie gewohnt die Ansicht.
- Oben stehen die Abstände in X, Y und Z, dort kannst du auch Zahlen eintippen. **Zurücksetzen** bringt das Teil an seinen Platz aus der Datei.

**Drehen** (Taste O) kippt und dreht Teile um ihre Mitte:

- Teil anklicken, dann an einem der drei Ringe ziehen: rot dreht um X, grün um Y, blau um Z. Gedreht wird in ganzen Grad, bei 45°, 90° und so weiter rastet es leicht ein.
- Am Teil selbst ziehen dreht es um die Hochachse.
- Oben einen **Winkel** eintippen und auf X, Y oder Z klicken dreht genau. Mit Minus geht es andersherum.
- Mehrere mit Strg ausgewählte Teile oder eine ganze **Datei** drehen sich gemeinsam.

Maße, Markierungen, Notizen, Farben und Logos drehen sich mit. Maße zwischen bewegten Teilen werden neu berechnet. Die neuen Plätze bleiben in der Werkblick-Datei und in allen anderen Formaten erhalten.

## Einstellungen

Oben rechts: Millimeter oder Zoll, **Durchmesser oder Radius** (Standard: Durchmesser), 0 bis 3 Nachkommastellen, helles oder dunkles Farbschema.

## Präsentieren

Der Knopf **Präsentieren** öffnet rechts alles, womit das Bauteil gut aussieht. **Alles ausschalten** ganz oben nimmt Materialien, Logos, Raum und Licht wieder weg.

**Technisch oder Realistisch:** Die Wahl bleibt, bis du sie änderst. Materialien passen sich an; Oberflächen und Licht wirken nur in „Realistisch“.

**Material:** Material anklicken, dann das Bauteil. Oben im Hinweis stellst du um, ob ein Klick eine einzelne **Fläche** oder das ganze **Element** trifft; **Alles** nimmt das ganze Modell. Gold wird gold, auch wenn das Teil vorher rot war. Mit „Farbe“ kannst du es danach trotzdem einfärben. „Ohne“ nimmt das Material wieder weg und holt die Farbe davor zurück. Die Materialien stehen in drei Gruppen: **Metall**, **Kunststoff** (PA, PA GF30, PA 12, PP, PE, PC, PC/ABS, ABS, POM, PVC, PTFE, PEEK, TPU, Plexiglas) und **Andere**. PA, PP, ABS und die anderen benannten Kunststoffe kommen in ihrer Naturfarbe; mit „Farbe“ färbst du sie danach ein. Eloxiertes Alu, Kunststoff matt und glänzend, Lack und 3D-Druck behalten die Farbe des Teils. Glas und klare Kunststoffe gelten immer für das ganze Bauteil.

**Oberfläche:** Poliert, fein oder grob erodiert, Ledernarbe, gebürstet, geriffelt oder 3D-Druck, passend zu jedem Material. Ist ein Material gewählt, kommt die Oberfläche mit dazu. Ohne gewähltes Material ändert ein Klick auf das Bauteil nur die Oberfläche. „Größe“ macht das Muster feiner oder gröber. Das ist nur Optik, Geometrie und Maße bleiben gleich.

**Raum:** Weiß, Werkstatt, Holzboden oder Dunkel stellt das Bauteil auf einen Boden. „Steht auf“ bestimmt, welche Seite unten liegt.

**Licht:** Fotostudio, Tageslicht, „Dunkel, edel“ und Warmer Raum, dazu ein Regler zum Drehen des Lichts. Steht das Bild still, wird es noch kurz feiner. „Technisch“ schaltet zurück zur normalen Ansicht mit Kanten.

**Logo und Text:** „Text“ oder „Logo oder Bild“ (PNG, JPG, SVG, WebP) wählen und auf die Stelle am Bauteil klicken. Danach Breite in Millimetern, Drehung, Farbe und Schrift einstellen, zum Verschieben im Modell ziehen. **Gravur** lässt es vertieft aussehen, die Geometrie ändert sich dabei nicht. „Weißen Hintergrund entfernen“ stellt Logos frei.

**Vorführung:** Das Teil dreht sich langsam im Vollbild, ohne Menüs und Maße. Logo und Text aus dem 360°-Video erscheinen auch hier. Tempo und Licht stehen unten und blenden sich aus, wenn die Maus ruht. Esc beendet.

**Datenblatt als PDF:** Eine Seite A4 mit großem Bild, drei Ansichten mit Hauptmaßen, Volumen, Gewicht und deinen gemessenen Maßen; bei sehr vielen Maßen kommt eine weitere Seite dazu. Titel, Artikelnummer, Firma, Logo und Bemerkung trägst du ein; Firma und Logo merkt sich der Browser. Das große Bild zeigt die aktuelle Blickrichtung und Darstellung.

## Werkblick-Datei (.wkk): mit Farben und Maßen speichern

„Speichern“ und dann **Werkblick-Datei speichern** (oder Strg+S). Die Datei enthält das Originalmodell mit Maßen, Farben, Materialien, Logos und Texten, Notizen, Markierungen, Ansichten, Schnitt und Licht. Zum Weiterarbeiten einfach wieder öffnen; vorher geöffnete Modelle werden dabei geschlossen.

Andere Programme können .wkk nicht lesen. Für sie ist der nächste Abschnitt da.

## In einem anderen Format speichern

Neben „Öffnen“ auf „Speichern“ klicken, unter „Nur das Modell, für andere Programme“ das Format wählen, speichern. Maße, Materialien, Logos und Texte sind darin nicht enthalten. So wird Werkblick auch zum Umwandler, zum Beispiel von STEP nach STL.

| Format | Inhalt |
| --- | --- |
| STEP | Exakte Flächen, Baugruppe, Namen, Farben |
| IGES | Exakte Flächen, Farben, Namen ohne Umlaute |
| BREP | Exakte Flächen, sonst nichts |
| 3MF, AMF, glTF, COLLADA, VRML 2.0 | Netz, Namen, Farben |
| OBJ | Netz, Namen; Farben an den Eckpunkten |
| 3DS | Netz, Farben, gekürzte Namen; große Teile werden aufgeteilt |
| PLY, OFF | Ein Netz mit Farben |
| STL | Ein Netz ohne Farben und Namen, in Millimetern |

- Gespeichert wird, was sichtbar ist, mit den Farben, die du vergeben hast. Der Schnitt, Maße und Notizen gehören nicht dazu. Mit dem Lasso gefärbte Bereiche fehlen in STEP, IGES und BREP, denn dort haben nur ganze Flächen eine Farbe.
- Aus STEP, IGES und BREP entsteht für die Netzformate ein feineres Netz als auf dem Bildschirm.
- Aus einem Netz wird durch das Speichern als STEP keine echte CAD-Geometrie: Ebene Flächen werden zusammengefasst, Bohrungen und Rundungen bleiben kleine Flächen. Das geht bis 60.000 Flächen.

## Genauigkeit

- **„exakt“** (STEP, IGES, BREP): berechnet aus der CAD-Geometrie.
- **„Netz“** (STL, 3MF, OBJ und andere): Diese Dateien enthalten nur Dreiecke. Werkblick erkennt darin Ebenen, Zylinder, Kegel und Kugeln. Wie genau das Ergebnis ist, hängt davon ab, wie fein die Datei exportiert wurde.
- Kleinste gedrehte Hüllbox und Schnittfläche sind immer Näherungen.
- STL-Dateien enthalten keine Einheit. Werkblick liest die Werte als Millimeter.
- Konische Flächen, die in Netzdateien glatt in Rundungen übergehen, werden nicht als Kegel erkannt. Dort hilft „Kreis 3 Punkte“.

## Wenn etwas nicht klappt

| Problem | Lösung |
| --- | --- |
| Start wird blockiert | Smart App Control ist aktiv: Windows-Sicherheit, „App- und Browsersteuerung“. Einmal ausgeschaltet, lässt es sich je nach Windows-Version nicht wieder einschalten. |
| „Werkblick läuft nicht mehr“ | Das Programm neu starten. Es beendet sich etwa drei Minuten nach dem Schließen des letzten Fensters selbst. |
| Keine 3D-Darstellung | Grafiktreiber aktualisieren und die Hardwarebeschleunigung im Browser einschalten. |
| Anderer Browser gewünscht | `werkblick.exe --browser` öffnet den Standardbrowser. |

## Selbst bauen

Nötig sind [Rust](https://rustup.rs), [Node.js](https://nodejs.org) ab Version 22, CMake und die Visual Studio Build Tools mit „Desktopentwicklung mit C++“. Der erste Schritt lädt den Quelltext von Open CASCADE und dauert am längsten.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-occt.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -Test
```

Das fertige Paket liegt danach in `dist\Werkblick`.

Die Browser-Version läuft ohne Installation und liest ebenfalls STEP. Sie braucht einmalig diese Vorbereitung; der zweite Befehl übersetzt Open CASCADE für den Browser.

```powershell
rustup target add wasm32-unknown-unknown wasm32-unknown-emscripten
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-browser-cad.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-browser.ps1
```

Das Ergebnis liegt in `dist\Browser`.
