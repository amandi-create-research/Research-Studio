# Research-Studio

Research Studio ist eine einzelne HTML-Datei (`Research Studio.html`). Öffne sie in Google Chrome; Projekte liegen im Speicher des Browsers.

## Version 2.5

Research Studio begleitet den ganzen Forschungsablauf in neun Etappen: Forschungsdesign, Literatursuche, Screening, Extraktion und Bewertung, Evidenzregister, Argumentation, Manuskript, Gutachten und Revision, Einreichung und Export. Die Änderungen der Version 2.5 stehen in `CHANGELOG_v2.5.md`, die der Version 2.4 in `CHANGELOG_v2.4.md`. Was sich gegenüber 2.2 geändert hat, steht in `CHANGELOG_v2.3.md`; Testergebnisse in `TEST_REPORT_v2.3.md`; die Zuordnung jeder Anforderung zum Code in `IMPLEMENTATION_CHECKLIST_v2.3.md`.

### Neu in Version 2.5
- **Stabile Begutachtung.** Jeder Gutachter arbeitet in kurzen Aufrufen je Abschnitt und einem Gesamtdurchgang; jeder fertige Teil wird sofort gespeichert. Ursachen von Abbrüchen stehen sichtbar im Panel, „Letzten Fehler kopieren“ unter Einstellungen.
- **Kernquellen.** Je Artikeltyp gehen höchstens so viele Quellen vollständig in Synthese und Text ein, wie unter Konzept und Einstellungen festgelegt; die übrigen eingeschlossenen Quellen sind Ergänzungsquellen mit Kurzextraktion. Scoping Reviews und Meta-Research schließen weiter alle Quellen ein und übergeben Häufigkeiten. Ein Zähler zeigt die zitierten Quellen gegenüber Richtwert oder Grenze der Zeitschrift.
- **Einleitung und Fazit als Rahmen.** Jeder Abschnitt hat eine Rolle. Einleitung und Fazit tragen die konventionelle Überschrift und eigene Regeln, werden nach dem Hauptteil geschrieben, und das Fazit zitiert nur Quellen, die der Text bereits nutzt. Die Gliederung wird vor dem Schreiben geprüft.
- **Rahmung prüfen.** Nach „Manuskript schreiben“ prüft die App, ob das Fazit die Frage der Einleitung beantwortet, und setzt Anweisungen auf Wunsch um. Die Qualitätsprüfung unter Einstellungen › Erweitert misst die Rahmung mit einer Rubrik und speichert den Wert mit der Prompt-Version.

### Begutachtung auf dem iPad
- Bildschirm eingeschaltet lassen und die App nicht wechseln, solange die Laufleiste arbeitet. iOS trennt sonst die Verbindung; die App hält den Bildschirm wach, soweit iOS das zulässt.
- Unterbrochene Teile setzen automatisch fort, sobald die App wieder sichtbar ist. Fertige Teile bleiben gespeichert und werden nicht wiederholt. Nach einem Neuladen genügt ein Tipp auf „Fortsetzen“.
- Meldet das Panel ein Ratenlimit des API-Kontos, arbeitet die App die Gutachten nacheinander ab. Unter Einstellungen lässt sich die Zahl gleichzeitiger Gutachtenaufrufe dauerhaft auf 1 setzen.
- Bei wiederholten Abbrüchen hilft „Letzten Fehler kopieren“ unter Einstellungen; der kopierte Text enthält weder API-Schlüssel noch Manuskripttext.

### Datenquellen
- Direkt abgefragt: PubMed, Europe PMC, OpenAlex, Crossref, Semantic Scholar (optional mit eigenem Schlüssel), Unpaywall (braucht eine Kontakt-E-Mail unter Einstellungen).
- Als Import mit dokumentierter Herkunft: Scopus, PsycINFO, Web of Science, CINAHL, Embase (RIS oder BibTeX).

### Tests
`cd tests && npm install && node e2e.cjs` führt die App in Chromium aus. Sprachmodelle und Datenbanken sind dabei simuliert; die Tests prüfen die Programmlogik, nicht die Qualität realer Modellantworten.

## Funktionen aus früheren Versionen

- **Verbindliche Wortzahl.** Jeder Abschnitt hat eine Obergrenze (Wortziel plus Toleranz, Standard 10 %). Überlange Entwürfe und Revisionen werden automatisch verdichtet, ohne Aussagen, Zahlen oder Zitationen zu streichen.
- **Geprüfte Revision.** Gutachterkorrekturen verlängern das Manuskript standardmäßig nicht. Nach jeder Überarbeitung prüft die App fünf Punkte (Kritik behoben, Inhalt erhalten, Wortzahl, Redundanz und Sprache, Zitationen), bessert einmal nach und markiert einen Punkt erst nach bestandener Prüfung als erledigt. Jede Revision lässt sich zurücknehmen.
- **Autopilot.** Auf Wunsch arbeitet er die ausgewählten Gutachterpunkte selbstständig ein (Etappe Prüfung, Bereich Revision).
- **Sprachliche Klarheit.** Ausgewählte Regeln aus ASD-STE100, einstellbar von 0 bis 100 (Standard 60).
- **Vorbildartikel.** Zusätzlich zu PubMed/PMID lassen sich ein bis zwei eigene Referenzartikel (PDF oder DOCX) hochladen; ausgewertet werden Aufbau, Argumentationsgang, Wortverteilung sowie Tabellen und Abbildungen.
- **Tabellen und Abbildungen.** Flussdiagramm, Jahresverteilung, Evidenzniveaus, Themen und Suchstrategie entstehen aus den Projektdaten; konzeptionelle Tabellen schlägt das Sprachmodell aus Evidenztabelle und Synthese vor. Export nach Word, LaTeX und Markdown.
- **DFG-Antrag (Sachbeihilfe).** Beschreibung des Vorhabens in der vorgegebenen Gliederung des DFG-Vordrucks 54.012 (Stand 09/26); das Literaturverzeichnis steht als Kapitel 3 an seinem Platz.
- **Referenzartikel ab der ersten Etappe.** Der Upload steht bereits im Konzept bereit, auch für Methodenkapitel.
- **Weitere Formate.** Policy Brief, Critical Essay / Perspective, Commentary / Viewpoint, Methodological Note, Research Protocol, wissenschaftliches Buchkapitel.
- **Schreibstilprofil.** Optional aus eigenen Manuskripten abgeleitet; ergänzt die Stilregeln.
- **Modelle.** Neue Modelle lassen sich unter Einstellungen › Erweitert eintragen, ohne den Code zu ändern.
- **Oberfläche.** Helles Design in Weiß, Hellblau und Blau; Navigation und Ablauf sind unverändert.

Bestehende Projekte, Bibliotheken, Versionen und Backups öffnen unverändert. Der Selbsttest unter Einstellungen prüft die Kernfunktionen ohne API-Guthaben, seit 2.5 auch Rollen der Abschnitte, Gliederungsprüfung, Kernquellenauswahl und Zusammenführung der Gutachterteile.
