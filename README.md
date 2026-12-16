# Leseatelier
Ein ruhiger, deutschsprachiger PDF-Leseplatz als installierbare Web-App. Das integrierte Beispielbuch enthält zwei echte PDFs.

## Lesen
- Wähle **PDF hinzufügen** oder ziehe eine oder mehrere PDFs in die App. Benenne die Kapitel und ordne sie per Ziehen oder Pfeiltasten im Dialog. Ein eigenes Buch kannst du später über das Menü **Buch bearbeiten** ändern oder löschen.
- Zum Blättern klicke außerhalb des Texts auf das Papier: rechts weiter, links zurück. Du kannst auch die Lesepfeile in der unteren Leiste, die Links-/Rechts-Tasten oder eine Wischgeste verwenden. Die Kapitel in der Bibliothek und die klickbare Seitenzahl springen direkt an eine Stelle.
- Der Lesefortschritt zählt die Seiten aller Kapitel zusammen. Klicke, tippe oder ziehe auf dem Balken: Die Vorschau zeigt Buchseite und Kapitel, der Sprung erfolgt erst beim Loslassen. Mit Fokus auf dem Balken springen die Pfeiltasten seitenweise, Pos1 und Ende an die Buchgrenzen. In der Doppelseite bleibt die genaue Zielseite für den Wechsel zur Einzelseite gespeichert.
- In der Doppelseite dreht sich das Blatt am Buchfalz mit dem Finger. In der Einzelseite gleitet es seitlich und legt die Nachbarseite frei. Wische nach links für die nächste oder nach rechts für die vorherige Seite. Ziehe zurück oder lass nach einer kurzen Bewegung los, um auf der Seite zu bleiben. Senkrechtes Scrollen und Pinch-Zoom bleiben verfügbar.
- Wechsle unten zwischen **Doppelseite** und größerer **Einzelseite**, sobald der Bildschirm Platz für beide Ansichten bietet. Die Wahl bleibt gespeichert. Auf schmalen Bildschirmen zeigt Leseatelier automatisch jeweils eine Seite. Bei der größeren Ansicht kann man nach unten scrollen, um die ganze Seite zu sehen.
- Öffne **Notizen**, um eine Seitennotiz anzulegen, zu ändern oder zu löschen. Bei einer Doppelseite wählst du im Dialog die PDF-Seite. Um Text hervorzuheben, wähle ihn mit der Maus aus und klicke **Markierung speichern**. Auf dem Touchscreen kannst du **Text markieren** einschalten und auf das erste und letzte Wort tippen; zum Markieren eines einzelnen Wortes reicht ein Tipp. Löschen kannst du Markierungen ebenfalls unter **Notizen**. Scans ohne auswählbaren PDF-Text unterstützen nur Seitennotizen; es gibt keine Texterkennung.
- Über die linke Schaltfläche in der Kopfleiste öffnest du die Bibliothek. Unter **Leseeinstellungen** kannst du Dunkelmodus, Umblätteranimation und Einzelseiten wählen. **Dunkles Papier** passt den Hintergrund und den normalen PDF-Text an. Bilder, Vektorgrafiken und eingescannte Seiten bleiben in Originalfarben; wenn sich Grafik und Text nicht zuverlässig trennen lassen, bleibt die Seite unverändert. Schalte **Dunkles Papier** aus, um alle Seiten unverändert zu zeigen. Die Systemeinstellung für reduzierte Bewegung hat Vorrang vor der Animation.
- Öffne zum Installieren die vollständige Website im Browser, nicht die eingebettete Projektvorschau. Wähle **App installieren** in der Bibliothek oder das Browsermenü. Die Installation benötigt HTTPS (lokal genügt `localhost`) und einen PWA-fähigen Browser, z. B. Edge oder Chrome unter Windows; auf iOS/iPadOS verwende Safari → Teilen → **Zum Home-Bildschirm**.

## Lokale Daten
Die App lädt eigene PDFs nicht hoch. PDF.js rendert sie im Browser; Dateien, Bücher, Einstellungen, Positionen, Notizen und Markierungen liegen in IndexedDB für dieses Profil und diese Website. Notizen und Markierungen ändern die Original-PDFs nicht. Ein Service Worker hält den App-Code, das Beispielbuch und die PDF-Ressourcen nach dem ersten erfolgreichen Online-Aufruf offline bereit. Private Fenster und das Löschen der Websitedaten können den Speicher leeren. Es gibt keine geräteübergreifende Synchronisierung; behalte die Original-PDFs. Für einen Import passwortgeschützter PDFs brauchst du eine entsperrte Kopie.

## Entwicklung und Tests
Voraussetzung: Node.js 22.13+ (oder eine neuere unterstützte LTS-Version).

```sh
npm ci
npm run dev
npm run build
npm run preview
```

```sh
npx playwright install --with-deps chromium firefox webkit
npm test
```

Die Playwright-Tests verwenden die Produktionsversion und decken Desktop, Tablet- und Telefongrößen, echte PDF-Dateien, Kapitelsprünge, Umschalten der Animation, reduzierte Bewegung, gespeicherten Stand und Offline-Lesen ab. Nach Änderungen zuerst `npm run build` ausführen. Die Beispiel-PDFs lassen sich mit `npm run make:demo`, die PNG-App-Icons mit `node scripts/make-icons.mjs` neu erstellen.

Mit laufendem `npm run preview` misst `node scripts/measure-turns.mjs --headed` Doppelseiten per Touch (emuliertes Tablet im Querformat) und Mausklick jeweils im hellen und dunklen Modus. `node scripts/measure-turns.mjs --single --headed` misst Einzelseiten getrennt für emuliertes Touch, Mausklicks und die Pfeiltasten. Die `requestAnimationFrame`-Abstände sind weder Compositor- noch Video-FPS; die Touch-Messung ersetzt keine Messung auf einem echten Gerät.

## GitHub Pages
Der Workflow baut bei Pushes auf `cursor/leseatelier-pwa-0670` mit `npm run build:pages` und veröffentlicht `dist` über GitHub Actions. Dieser Build verwendet `/leseatelier/` als Basispfad. `npm run build` bleibt für Hosting am Domain-Stamm. Die Pages-Version übernimmt keine Bibliothek aus einer früheren Vorschau unter einer anderen Domain. `node scripts/check-pages.mjs <Website-URL>` prüft PDF-Rendering, PWA-Pfade und Offline-Navigation gegen eine laufende Pages-Version.
