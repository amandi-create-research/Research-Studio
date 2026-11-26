# Research Studio v2.3 – Testbericht

Datum: 26.11.2026 · Prüfling: `Research Studio.html` (Version 2.3) · Testsuite: `tests/e2e.cjs` (Chromium über Playwright)

## Wichtiger Hinweis zur Aussagekraft

Alle Tests in diesem Bericht sind **Mock-Tests**. In dieser Entwicklungsumgebung gab es weder einen API-Schlüssel noch Netzzugang zu PubMed, OpenAlex, Semantic Scholar, Unpaywall, Crossref oder den Sprachmodell-Anbietern. Sprachmodell und Datenbanken wurden deshalb durch eine Simulation ersetzt (`tests/mocks.cjs`), PubMed durch synthetische Testdatensätze (`tests/fixtures.cjs`, alle Titel beginnen mit „Testdatensatz“, alle DOIs mit dem nicht vergebenen Präfix 10.0000).

Die Tests belegen, dass Programmlogik, Sicherungen, Datenflüsse, Wiederaufnahme, Budgetkontrolle und Exporte korrekt arbeiten. Sie belegen **nicht**, wie gut reale Modelle schreiben, begutachten oder bewerten. Ein **Live-Durchlauf mit der Benchmark-Frage wurde nicht durchgeführt** (extern blockiert) und wird hier nicht als erfolgreich dargestellt.

## Ergebnis

**59 von 59 Prüfungen bestanden.** Ausführung: `cd tests && npm install && node e2e.cjs` (Laufzeit etwa 3 Minuten). Zusätzlich besteht der eingebaute Offline-Selbsttest der App mit 33 von 33 Prüfungen (Zitierstil, Import, Belegprüfung, Wortbudget, Instrumente, Abbildungen).

| Gruppe | Prüfungen | bestanden |
|---|---|---|
| Regression (Selbsttest, Projekt aus v2.2, keine JS-Fehler) | 3 | 3 |
| A Orchestrierung, Budget, Fehler, Wiederaufnahme | 13 | 13 |
| B Literatursuche | 7 | 7 |
| C Evidenzregister und Aussagen | 7 | 7 |
| D Neuheit, Argumentation, Artikeltyp | 4 | 4 |
| E Bewertung und Berichtsstandard | 3 | 3 |
| F Manuskript und Kontext | 3 | 3 |
| G Begutachtung und Revision | 9 | 9 |
| H Forschungsgedächtnis | 2 | 2 |
| I Zeitschrift und Export | 4 | 4 |
| J Oberfläche | 3 | 3 |
| Benchmark-Ablauf | 1 | 1 |

Getestete Fehlerfälle: Datenbank lehnt ab (Semantic Scholar 403), Antwort ohne Daten bis zum Zeitlimit, abgeschnittene und leere Modellantworten, fehlerhaftes JSON, Modell ohne Unterstützung der Aufwandsstufe (400), fehlender API-Schlüssel eines Anbieters, Budget reicht nicht, Seite wird mitten im Schreiben neu geladen, Aussagenprüfung wird abgebrochen, widersprüchliche Gutachterempfehlungen, Volltext nicht abrufbar.

## Benchmark (Mock-Durchlauf)

Frage: „How does the underrepresentation of individuals with lifelong cognitive impairments in dementia research affect the clinical applicability and validity of cognitive decline prediction models?“ · Artikeltyp Perspective Article · 1 200 Wörter · Modus „Wissenschaftliche Arbeit“, später „Einreichung“.

Durchlaufen wurden alle 15 geforderten Schritte: Forschungsdesign, Suche in drei Datenbanken (12 PubMed-Testdatensätze, OpenAlex und Semantic Scholar mit Duplikaten), Screening, Extraktion, Bewertung mit fünf Instrumenten, Evidenzregister (32 Befunde, davon 20 wörtlich belegt, 1 Stelle nicht gefunden), Neuheitsprüfung, Argumentationsplan mit GRADE, Abschnitte mit Wortbudget (1 180 von 1 200 Wörtern, kein Abschnitt über der Obergrenze), zwei- und dreiköpfige Begutachtung mit Herausgeber, gezielte Revision mit unabhängiger Nachprüfung, abschließende Aussagenprüfung (55 Aussagen) und Einreichungspaket.

Zusätzlich lief ein **Scoping Review** im Modus „Einreichung“: Kalibrierung der Suche, protokollierter Datenbankfehler, Zitationssuche, Scopus-Import, PRISMA-ScR-Vorprüfung (22 Items), drei Gutachterrollen und eine Aussagenprüfung mit 104 Aussagen.

## Gemessene Veränderungen gegenüber v2.2

Gemessen in derselben Testumgebung. Es sind Zeichen- und Tokenzahlen der Anfragen, keine realen Kosten.

| Messgröße | v2.2 | v2.3 | Veränderung |
|---|---|---|---|
| Schreibprompt eines Abschnitts, 12 Studien (Zeichen) | 28 786 | 17 761 | −38 % |
| Schreibprompt eines Abschnitts, 40 Studien (Zeichen) | 106 759 | 19 041 | −82 % |
| Summe der angeforderten Token-Obergrenzen, 48 Aufrufe des Benchmarks | 1 536 000 (≥ 32 000 je Aufruf) | 479 500 | −69 % |
| Geprüfte Aussagen bei 104 zitierten Sätzen | höchstens 90 | 104 von 104 | vollständige Abdeckung |
| Sätze ohne Zitation geprüft | nein | ja | neu |
| Gutachtertext aus dem Prompt-Cache gelesen | nein | 10 993 Tokens | neu |
| Wiederaufnahme nach Neuladen beim Schreiben | Neustart des Schritts | nur fehlende Abschnitte | gemessen: 2 statt 4 Schreibaufrufe |

Die Summe der Token-Obergrenzen bestimmt, wie viel Budget die App vorsorglich reserviert und wie viel ein Modell höchstens ausgeben darf. Die tatsächlichen Kosten hängen von der Länge der realen Antworten ab und sind erst in einem Live-Lauf messbar.

**Erwartet, aber nicht gemessen:** geringere reale API-Kosten pro Manuskript, weniger leere Gutachten, bessere Kohärenz und Originalität der Texte. Dafür ist ein Live-Lauf mit deinem Schlüssel nötig.

## Während der Tests gefundene und behobene Fehler

1. Die JSON-Rettung behielt ein unvollständiges letztes Element. Sie schneidet jetzt nur noch zwischen Array-Elementen.
2. Eigene Modelle verloren beim Laden die Angabe, ob sie eine Aufwandsstufe unterstützen.
3. Der Autopilot hätte die Unpaywall-Suche bei bereits verifizierten Datensätzen nie angestoßen.
4. Nach einer Revision konnten neu vorgemerkte Aussagen eine Fehlermeldung des Autopiloten auslösen. Revisionsrunden sind jetzt pro Begutachtung begrenzt, und geänderte Aussagen werden gezielt nachgeprüft.
5. Anfragen, die nie Antwortköpfe liefern, unterlagen keinem Zeitlimit.
6. Lange Schaltflächen erzeugten auf 390 px Breite horizontales Scrollen.

## Nicht getestet

Live-Abfragen aller Datenbanken und Sprachmodelle, die ergänzende Konzeptsuche, das Ergänzen kurzer Abschnitte, die manuelle Bearbeitung von Bewertungen in der Oberfläche, gezielte Prompt-Injection-Angriffe sowie Safari und iPad (geprüft wurde Chromium mit 1 360 und 390 px Breite).

## Artefakte

Nach einem Lauf liegen in `tests/out/`: `results.json` (alle Prüfungen und Metriken), `benchmark-package.zip` (Einreichungspaket aus dem Mock-Lauf), `response-to-reviewers.md`, Screenshots in `shots/` und `console.log`. Der Ordner ist nicht versioniert.
