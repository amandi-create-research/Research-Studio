# Research Studio v2.3 – Änderungen

## Zuverlässigkeit und Kosten
- Aufgabenbezogene Ausgabe- und Denkbudgets statt pauschal mindestens 32 000 Tokens; Aufwandsstufe wird an Claude-Modelle übermittelt.
- Modellrouter: Modell je Aufgabe wählbar; fehlt der Schlüssel eines Anbieters, übernimmt das gleichwertige Modell des anderen.
- Persistentes Aufgabenjournal mit Status, Kosten, Fehlern und „Fortsetzen“; unterbrochene Schritte setzen am letzten gespeicherten Stand fort.
- Zeitlimits, begrenzte Wiederholungen, Rettung unvollständiger JSON-Antworten, Projekt-Cache für deterministische Aufgaben.
- Budget: Schätzung vor dem Start, Reservierung des ungünstigsten Falls, Warnungen bei 50, 80 und 95 %, Halt vor Überschreitung, Kosten nach Etappe und Aufgabe, gemeldete und geschätzte Kosten getrennt; Prompt-Cache bei der Begutachtung.
- Arbeitsmodi „Schnelle Recherche“, „Wissenschaftliche Arbeit“, „Einreichung“.

## Literatursuche
- Semantic Scholar, Unpaywall, Importe aus Scopus, PsycINFO und weiteren Datenbanken mit Suchstring, Datum und Trefferzahl.
- Vollständiges Suchprotokoll mit Duplikaten, Filtern und Fehlern; Provenienz je Datensatz; gescheiterte Suchen werden im Methodenteil nie als durchgeführt dargestellt.
- Zitationssuche vorwärts und rückwärts mit Markierung möglicher Schlüsselpublikationen, Konzeptabdeckung, ergänzende Konzeptsuchen.

## Evidenz
- Neue Etappe „Evidenzregister“: jeder Befund mit fester ID, Prüfstatus, Fundort und Textgrundlage; Themen, Einschränkungen und Widersprüche.
- Aussagenprüfung ohne 90er-Grenze, auch für Sätze ohne Zitation; Kategorien gestützt, teilweise, widersprochen, nicht gestützt, nicht prüfbar, Interpretation; „gestützt“ nur mit im Quelltext auffindbarer Stelle; Bestätigen, Ablehnen, Korrigieren; veraltete Prüfungen werden archiviert und gezielt erneuert.
- Methodische Bewertung mit RoB 2, ROBINS-I, QUADAS-2, PROBAST, JBI, CASP, AMSTAR 2, SANRA und AGREE II; GRADE je Thema; PRISMA-2020- und PRISMA-ScR-Vorprüfung.

## Argumentation und Schreiben
- Neuheitsprüfung vor dem Schreiben, Argumentationsplan mit neun Elementen, argumentative Funktion je Abschnitt, Begriffsliste.
- Neue Artikeltypen Perspective Article und Systematisches Review; Critical Essay als eigener Typ; artikeltypspezifische Logik für alle Formate.
- Abschnittsbezogene Evidenzpakete statt des gesamten Literaturkorpus; Funktion „Ergänzen“ für zu kurze Abschnitte.

## Begutachtung
- Drei unabhängige Gutachterrollen (Methodik und Evidenz, Originalität und Theorie, Darstellung), Herausgebersynthese mit Konflikten und bewusst nicht übernommenen Kommentaren, drei Begutachtungsmodi, Antwortschreiben an die Gutachter, begrenzte Revisionsrunden.

## Gedächtnis, Zeitschrift, Export
- Forschungsgedächtnis über alle Projekte; Übernahme früherer Extraktionen mit Herkunft und Pflicht zur Anwendbarkeitsprüfung.
- Zeitschriftenprofil mit Quelle, Abrufdatum und Verifikationsstatus; Erklärungen im Export; CSL-JSON; Einreichungspaket als ZIP.

## Oberfläche
- Neun Etappen mit klareren Namen, Arbeitsmodus, Aufgaben und Kosten im Kopfbereich, eingeklappte Experteneinstellungen, flache Flächen ohne Verläufe, Schaltflächen brechen auf schmalen Bildschirmen um.

## Kompatibilität
- Projekte, Backups, Versionen und Gutachten aus v2.2 öffnen unverändert; die neue Etappe wird bei fortgeschrittenen Projekten automatisch aus der vorhandenen Extraktion aufgebaut. Schema-Version 3, Backup-Format 3 (ältere Backups bleiben importierbar).
