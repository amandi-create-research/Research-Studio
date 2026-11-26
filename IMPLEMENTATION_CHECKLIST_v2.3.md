# Research Studio v2.3 – Umsetzungs-Checkliste und Rückverfolgbarkeit

Ausgangsstand: Version 2.2, Commit `a7796a5` auf `main` (Sicherungspunkt). Alle Änderungen liegen in `Research Studio.html` (Module als gekennzeichnete Abschnitte) und in `tests/`.

Status: **getestet** = umgesetzt und automatisiert geprüft (Mock-Tests, siehe `TEST_REPORT_v2.3.md`) · **ungetestet** = umgesetzt, nicht automatisiert geprüft · **teilweise** = nur ein Teil der Anforderung umgesetzt · **extern blockiert** = hängt von einem Zugang ab, der hier fehlt · **nicht umgesetzt**.

## Modul A: Orchestrierung, Zuverlässigkeit, Kosten

| Anforderung | Umsetzung (Funktion) | Status | Prüfung | Grenzen |
|---|---|---|---|---|
| Aufgabenbezogene Ausgabebudgets statt pauschaler 32 000 Tokens | `TASK_PROFILES`, `outBudget`, `ai` | getestet | Screening fordert 6 500 statt ≥ 32 000 an | Werte sind Startwerte, je Aufgabe änderbar |
| Denkbudget getrennt vom sichtbaren Budget | `EFFORT_ALLOWANCE`, `output_config.effort` (Claude) | teilweise | effort=low gesendet; 400 ohne effort → eine Wiederholung | OpenAI: kein Reasoning-Parameter (Modellunterstützung unbekannt) |
| Strukturierte Ausgaben, keine volle Neuerzeugung bei Teilfehlern | `salvageJson`, Validierung je Feld | teilweise | abgeschnittenes JSON: vollständige Elemente bleiben | keine API-seitigen JSON-Schemata (`output_config.format`), da eigene/ältere Modelle sie nicht sicher unterstützen |
| Zentraler Modellrouter, Modell je Aufgabe, Ein-Anbieter-Fallback | `routeModel`, `FALLBACK_MODELS`, Einstellungen › Aufgaben | getestet | ohne Claude-Schlüssel läuft die Aufgabe auf OpenAI | Fallback-Zuordnung fest hinterlegt |
| Persistenter Aufgaben-Orchestrator (ID, Projekt, Abhängigkeiten, Status, Versionen, Kosten, Fehler) | `run`, `S.tasks`, `showTasks`, `RESUME` | getestet | Neuladen mitten im Schreiben → pausiert → Fortsetzen schreibt nur Fehlendes | Status „pending“ wird nur bei Unterbrechung genutzt |
| Checkpoints, Wiederaufnahme ohne Wiederholung | Speichern je Abschnitt, je Prüfpaket, je Gutachter | getestet | abgebrochene Aussagenprüfung setzt am Paket fort | — |
| Begrenzte Wiederholungen, Zeitlimit, Ratenlimit, Abbruch | `postWithRetry`, `readEvents`, `ai` | getestet | Zeitlimit: genau eine Wiederholung, dann Meldung | — |
| Ungültigmachen nachgelagerter Ergebnisse | Signaturen `sigIncluded`, `sigManuscript`; „veraltet“-Hinweise; geänderte Aussagen neu geprüft | teilweise | geänderte Aussage archiviert und einzeln neu geprüft | freigegebene Etappen werden nicht automatisch neu berechnet, nur markiert |
| Budget: Schätzung vorab, Reservierung, Warnschwellen, Pause, je Etappe und Aufgabe, gemeldet vs. geschätzt | `estimateJob`, `budgetCheck`, `S.reserved`, `budgetWarnings`, `showCosts` | getestet | Aufruf über Restbudget wird vor dem Senden gestoppt | Preise eigener Modelle muss man selbst eintragen |
| Wiederverwendung gültiger Ergebnisse | Projekt-Cache für deterministische Aufgaben | getestet | zweite identische Anfrage ohne API-Aufruf | „neu erstellen“-Schaltflächen umgehen den Cache |
| Keine unkontrollierten Revisionsschleifen | `maxRevCycles`, `autoRounds`, weicher Halt im Autopilot | getestet | Autopilot hält nach begrenzten Runden am Kontrollpunkt | — |

## Modul B: Literatursuche

| Anforderung | Umsetzung | Status | Prüfung | Grenzen |
|---|---|---|---|---|
| PubMed, OpenAlex, Europe PMC, Crossref erhalten | unverändert | getestet (Selbsttest offline) | — | Live-Prüfung hier nicht möglich (Netz gesperrt) |
| Semantic Scholar | `s2Search`, `recordFromS2`, optionaler Schlüssel | getestet (Mock) | Treffer, Duplikate, Fehlerfall | Kontingent ohne Schlüssel knapp |
| Unpaywall | `unpaywallFor` in `prepareCore` | getestet (Mock) | Link mit Hinweis, wenn Direktabruf verweigert wird | braucht Kontakt-E-Mail; viele Server erlauben keinen Abruf aus dem Browser |
| Scopus, PsycINFO | Import mit Herkunft, Suchstring, Datum, Trefferzahl | teilweise | Scopus-Import dokumentiert | keine API-Anbindung (Lizenz) – extern blockiert |
| Datenbankspezifische Anfragen | PubMed (Tags), OpenAlex, Semantic Scholar (Boolesche Syntax) | getestet | Anfragen im Protokoll | Anfragen aus denselben Suchblöcken abgeleitet |
| Paginierung, Normalisierung, Deduplizierung | vorhanden + Semantic-Scholar-Token | getestet | Duplikate je Lauf gezählt | — |
| Suchprovenienz je Lauf und Datensatz | `newRun`, `provenance`, `provenancePanel`, CSV | getestet | Datensatz kennt beide Läufe | — |
| Methodenteil nur aus tatsächlichen Suchen; gescheiterte nie als durchsucht | `processFacts` | getestet | Hinweis „FAILED … never describe“ | — |
| Zitationssuche vorwärts/rückwärts, Schlüsselpublikationen | `citationSearchCore` (OpenAlex) | getestet (Mock) | Kandidaten, Markierung | höchstens 25 Ausgangsstudien |
| Ergänzende Konzeptsuche, getrennt dokumentiert | `conceptSearchCore` | ungetestet | — | — |
| Abdeckungsübersicht je Konzept | `conceptCoverage`, `coveragePanel` | getestet | Status je Block | Begriffsabgleich, keine Semantik |
| Erkennen zu enger/zu breiter Suche | Kalibrierung (bestehend) + Hinweis | getestet (Kalibrierung im Scoping-Lauf) | — | beruht auf PubMed-Zahl, weitere Datenbanken nur angezeigt |
| Widersprüchliche Befunde finden | Evidenzregister (Modul C) | getestet | — | — |

## Modul C: Evidenzregister und Aussagenprüfung

| Anforderung | Umsetzung | Status | Prüfung | Grenzen |
|---|---|---|---|---|
| Stabile IDs für Befunde und Aussagen | `F…`, `C…` aus Inhalt gehasht | getestet | — | — |
| Aussage mit Typ, Quellen, Stelle, Fundort, Grundlage, Status, Begründung, menschlicher Entscheidung | `checkClaimBatch`, `claimRow` | getestet | — | Abschnittsversion über Signatur, nicht als Nummer |
| Evidenz vor dem Schreiben | Etappe „Evidenzregister“, `buildLedger`, `ledgerAICore` | getestet | — | — |
| Abschnittsbezogene Evidenzpakete | `sectionEvidence` | getestet | Prompt enthält Paket | Auswahl per BM25 |
| Trennung Befund / Interpretation / Proposition / Hypothese | `EPISTEMIC_RULES`, Klassifikation unbelegter Sätze | getestet | — | Einhaltung hängt vom Modell ab |
| Keine 90er-Grenze, Pakete, auch unbelegte Aussagen | `claimsCore`, `promptClassify` | getestet | 104 von 104 geprüft | Modus „Schnell“ prüft unbelegte Sätze nicht (sichtbar „nicht geprüft“) |
| Prüfdimensionen (Existenz, Passung, Stelle, Population, Zahlen, Kausalität, Übergeneralisierung, Widerspruch) | Prompt + `flags` + deterministische Regeln | getestet | Herabstufung ohne auffindbare Stelle | Semantik durch das Modell |
| Sechs Kategorien | gestützt, teilweise, widersprochen, nicht gestützt, nicht prüfbar, Interpretation (gekennzeichnet/Kennzeichnung nötig) | getestet | — | — |
| Bibliografie ≠ Belegprüfung | getrennter Metadatenstatus | getestet | — | — |
| Oberfläche: filtern, Stelle ansehen, bestätigen, ablehnen, korrigieren, exportieren | `claimsLedgerPanel`, `findingsLedgerPanel`, CSV | getestet | — | — |
| Veraltete Prüfungen bei Änderungen | `claimsOutdated`, nur geänderte neu prüfen | getestet | — | — |

## Modul D: Neuheit und Argumentation

| Anforderung | Umsetzung | Status | Prüfung | Grenzen |
|---|---|---|---|---|
| Neuheitsprüfung vor dem Schreiben, literaturbasiert, Optionen, Bestätigung | `noveltyCore`, `noveltyPanel` | getestet | — | Grundlage sind die gefundenen Studien |
| Lücke nicht aus geringer Trefferzahl | Prompt-Regel + Abdeckungsangabe | getestet | — | — |
| Argumentationsplan (9 Elemente), Funktion je Abschnitt | Synthese-Erweiterung, `argumentPanel`, `fn` | getestet | — | — |
| Artikeltyp-spezifische Logik | `TYPE_ARGUE`, neue Typen Perspective Article und Systematisches Review | getestet (Perspective, Scoping) | — | Meta-Analyse nicht umgesetzt |

## Modul E: Bewertung und Berichtsstandards

| Anforderung | Umsetzung | Status | Prüfung | Grenzen |
|---|---|---|---|---|
| RoB 2, ROBINS-I, QUADAS-2, PROBAST, JBI (Querschnitt, Kohorte), CASP, AMSTAR 2, SANRA, AGREE II | `APPRAISAL_TOOLS`, `toolFor`, `appraiseCore` | getestet | Instrumente gewählt, Regeln | Fall-Kontroll-, Mixed-Methods- und psychometrische Studien ohne Instrument; ROBINS-I 2016 und PROBAST 2019 (neuere Fassungen existieren); AMSTAR 2 nur kritische Domänen |
| Begründung, Belegstelle, „keine Information“ statt Erfindung | Validierung je Domäne | getestet | ungültiges Urteil → unklar | — |
| Menschliche Korrektur und Bestätigung | `appraisalModal` | ungetestet (Oberfläche) | — | — |
| GRADE je Thema | `gradeCore`, `gradePanel` | getestet | — | vorläufig, auf Themenebene |
| Berichtsstandard-Audit | PRISMA 2020, PRISMA-ScR, SANRA | teilweise | PRISMA-ScR mit 22 Items | CONSORT, STROBE, TRIPOD, SPIRIT nicht hinterlegt |
| Keine Impact-Faktoren | Prompt-Regel | ungetestet | — | — |

## Modul F: Manuskript und Kontext

| Anforderung | Umsetzung | Status | Prüfung |
|---|---|---|---|
| Abschnittsbezogener Kontext statt gesamtem Korpus | `buildWriteContext`, `compactWritten` | getestet | −82 % Promptgröße bei 40 Studien |
| Begriffs- und Abkürzungsliste | `glossaryBlock`, Bearbeitung im Argumentationsplan | getestet |
| Wortzahl deterministisch, gezielt kürzen oder ergänzen | bestehend + `doExpand` | getestet (Kürzen), ungetestet (Ergänzen) |
| APA 7 und bestehende Exporte | unverändert, ergänzt | getestet |

## Modul G: Begutachtung

| Anforderung | Umsetzung | Status | Prüfung |
|---|---|---|---|
| Gutachter A, B, C unabhängig, verschiedene Modelle möglich | `REVIEWERS`, `reviewerModel`, Einstellungen | getestet |
| Strukturierte Befunde (ID, Rolle, Schwere, Abschnitt, Stelle, Begründung, Vorschlag, Kriterium, Status) | `promptReviewer` | getestet |
| Herausgeber: zusammenführen, Konflikte, Prioritäten, „nicht übernehmen“ | `promptEditor` | getestet |
| Gezielte Revision, Nachprüfung, Versionen, Antwortschreiben | bestehend + `buildResponseDoc` | getestet |
| Begrenzte Revisionsrunden | `maxRevCycles` | getestet |
| Drei Modi; Einreichung unterdrückt methodische Kritik nicht | `REVIEW_MODES` | getestet |
| Prompt-Cache für gemeinsamen Manuskripttext | `cachePrefix` | getestet (Mock) |

## Modul H: Forschungsgedächtnis

| Anforderung | Umsetzung | Status | Grenzen |
|---|---|---|---|
| Projektübergreifende Publikationen, Hypothesen, Lücken, Gutachterbefunde | `buildMemory`, `viewMemory` | getestet | wird bei jedem Öffnen aus den Projekten berechnet |
| Kontrollierte Wiederverwendung mit Provenienz und Anwendbarkeitsprüfung | `findReuse`, `applyReuse`, Sperre bis zur Prüfung | getestet | nur Extraktion und Bewertung |
| Forschungskarte | Liste Projekte → Themen → verbindende Publikationen | teilweise | keine grafische Netzdarstellung |

## Modul I: Zeitschrift und Einreichung

| Anforderung | Umsetzung | Status | Grenzen |
|---|---|---|---|
| Zeitschriftenprofil mit Quelle, Datum, Verifikationsstatus | `journalPanel`, `journalCore` | getestet | Richtlinien können nicht aus dem Browser abgerufen werden (CORS); Einfügen und Abgleich durch dich |
| Erklärungen | `declarationsPanel`, Export | getestet | — |
| CSL | CSL-JSON-Export | teilweise | keine Formatierung in beliebigen CSL-Stilen in der App |
| Einreichungspaket | `buildPackage` | getestet | — |
| Quantitative Synthese nur aus Berechnung | nicht umgesetzt (keine erfundenen Werte, da es keine Berechnung gibt) | nicht umgesetzt | — |

## Modul J: Oberfläche

| Anforderung | Umsetzung | Status | Grenzen |
|---|---|---|---|
| Arbeitsablauf in Etappen nach Vorgabe | 9 Etappen (Screening getrennt von „Extraktion und Bewertung“) | getestet | Abweichung von 8: getrennte Freigabe von Screening und Extraktion ist methodisch nötig |
| Arbeitsmodi Schnell, Wissenschaftlich, Einreichung | `MODES` | getestet | — |
| Aufgaben, Kosten, Modus im Kopfbereich; erweiterte Einstellungen eingeklappt | `showTasks`, `showCosts`, `editMode` | getestet | — |
| Status nie nur über Farbe | Chips mit Text | getestet (alle Schaltflächen benannt) | — |
| Ohne Verläufe, responsiv, Dunkelmodus | CSS | getestet (390 px) | — |

## Architektur und Sicherheit

| Anforderung | Umsetzung | Status |
|---|---|---|
| Logische Module | gekennzeichnete Abschnitte „Module A … J“ in der Datei | umgesetzt; bewusst eine Datei (GitHub Pages und Download ohne Build) |
| Versionierte Schemata, Migration | `schemaVersion: 3`, `migrateProject`, Backup Version 3 | getestet |
| Keine Schlüssel in Exporten | geprüft im Paket | getestet |
| Fremdtexte als Daten | Hinweis in jedem Kontext, Textknoten statt HTML | ungetestet gegen gezielte Angriffe |
| Version 2.3 | Kopfzeile, `APP_VERSION` | umgesetzt |
