# Research Studio 2.5

Version 2.5 macht die Begutachtung auf dem iPad stabil, begrenzt die Zahl der Quellen, die vollständig in Synthese und Text eingehen, schreibt Einleitung und Fazit als Rahmen des Manuskripts und prüft diese Rahmung automatisch. Bestehende Projekte, Bibliotheken, Versionen und Backups öffnen unverändert; jede neue Eigenschaft hat beim Laden einen Fallback für Daten aus 2.4. Die Stilregeln (`DEFAULT_RULES`) sind unverändert.

## 1. Die Begutachtung bricht nicht mehr ab

**Ursache in 2.4.** Jeder Gutachter war ein einziger, mehrminütiger Aufruf über das ganze Manuskript mit bis zu 14 000 angeforderten Tokens. Auf dem iPad trennt iOS laufende Verbindungen, sobald der Bildschirm sperrt oder die App in den Hintergrund geht; die Bildschirmsperre wurde nur einmal zu Beginn verhindert und danach nicht erneut angefordert. `ai()` wiederholte nach einem Abbruch genau einmal und begann den langen Aufruf von vorn. Parallele Gutachter mit großer Eingabe überschritten bei niedriger Nutzungsstufe des API-Kontos die Grenze für Tokens pro Minute (HTTP 429). Die Ursache eines Abbruchs war nur als Tooltip sichtbar.

**Änderungen.**
- Abschnittsweise Begutachtung: je Rolle ein kurzer Aufruf pro Abschnitt (Profil `review_section`, 2500 sichtbare Tokens, Denkstufe niedrig, höchstens 4 Punkte) und ein Gesamtdurchgang über eine kompakte Manuskriptkarte (Profil `review_global`, 3500 sichtbare Tokens, Denkstufe mittel, höchstens 6 Punkte; nur er liefert Urteil und Empfehlung). Abschnitte mit „nur Überschrift“, Literaturverzeichnis oder Anhang werden übersprungen. Angefordert werden höchstens 5000 Tokens je Abschnittsaufruf und 9500 im Gesamtdurchgang.
- Das gemeinsame Präfix (Kontext, Gattung, Argumentationsplan, Gliederung mit Rolle und Funktion) geht als zwischengespeicherter Prompt-Anfang an das Modell. Je Rolle läuft zuerst ein Aufruf, danach die übrigen, damit der Zwischenspeicher geschrieben ist.
- Jeder Teil wird sofort gespeichert. Ein Neustart ruft nur offene Teile auf; fällt ein Teil aus, bleiben alle anderen erhalten. Die Statuschips zeigen den Fortschritt je Rolle („5 von 9 Teilen“).
- Zusammenführung je Rolle ohne Modellaufruf: Punkte mit gleichem Abschnitt und überlappender Textstelle werden zu einem Punkt, der schwerere Befund und beide Texte bleiben erhalten; höchstens 12 Punkte je Rolle, nach Schweregrad sortiert. Danach Herausgebersynthese oder direkter Revisionsplan wie bisher.
- Gleichzeitigkeit: höchstens 2 Aufrufe parallel, unter Einstellungen von 1 bis 3 wählbar. Nach dem ersten HTTP 429 eines Laufs arbeitet die App für den Rest des Laufs nacheinander.
- Der bisherige Einzelaufruf bleibt als Option „Ganzes Manuskript in einem Aufruf“ erhalten; die Oberfläche empfiehlt ihn nur unter 2500 Wörtern.
- Gutachterprompts mit kompakter Ausgabe: `issue_de` höchstens 40 Wörter, `rationale_de` 30, `suggestion_de` 40, `quote` 20, `verdict_de` nur im Gesamtdurchgang und höchstens 80; JSON ohne Einrückung.
- Sichtbare Diagnose im Begutachtungspanel mit Ursache und nächstem Schritt für Verbindungsabbruch, Ratenlimit, Überlastung, unvollständige Antwort, Guthaben und Budget. Unter Einstellungen „Letzten Fehler kopieren“ (Aufgabe, Modell, Fehlercode, Meldung des Anbieters, Dauer, `max_tokens`, Zeitpunkt, verborgene Seite; kein Schlüssel und kein Manuskripttext). Das KI-Protokoll vermerkt je Aufruf, ob die Seite währenddessen verborgen war.
- `keepAwake()` fordert die Bildschirmsperre bei jedem Lauf und nach jeder Rückkehr in die App erneut an und gibt sie am Ende frei. Lange Läufe zeigen „Bildschirm eingeschaltet lassen und die App nicht wechseln“.
- Bricht ein Aufruf ab, während die Seite verborgen war, erhält der Teil den Status „unterbrochen“; sobald die App wieder sichtbar ist, setzt sie den Lauf automatisch fort. Nach einem Neuladen bietet sie „Fortsetzen“ mit einem Tipp an.
- Wiederholungen in `ai()` und `postWithRetry`: bei Zeitüberschreitung, Stream- und Netzfehler bis zu drei Wiederholungen nach 5, 15 und 30 Sekunden, bei verborgener Seite erst nach der Rückkehr; bei HTTP 429 und 529 bis zu sechs Versuche unter Beachtung von `retry-after`, danach „unterbrochen“ statt „fehlgeschlagen“. Teiltexte abgebrochener Versuche bleiben erhalten und werden nur genutzt, wenn kein vollständiger Versuch gelingt. Abbrechen durch die Nutzerin beendet sofort.
- Synthese, „Manuskript schreiben“, Extraktion, älterer Gutachtenpfad und Prüfung gegen den Berichtsstandard nutzen dieselbe Robustheit. „Manuskript schreiben“ setzt nach einer Unterbrechung beim nächsten leeren Abschnitt fort und schreibt fertige Abschnitte nicht neu.

**Tests.** Stream-Abbruch im dritten Abschnittsaufruf mit Fortsetzung nur offener Teile; erster HTTP 429 mit Gleichzeitigkeit 1 und vollständiger Begutachtung; verborgene Seite mit Status „unterbrochen“ und automatischer Fortsetzung; Neuladen mitten in der Begutachtung ohne doppelte Punkte; Obergrenzen 5000 und 9500 Tokens; sichtbare Meldung zu HTTP 429; Zusammenführung zweier überlappender Punkte; Wiederholungslogik; Diagnose zum Kopieren ohne Schlüssel und Text.

**Abweichungen.**
- *Batch-Schnittstelle (1.7) nicht umgesetzt.* Die Message-Batches-Schnittstelle von Anthropic ist aus dem Browser mit den bestehenden Kopfzeilen nicht verlässlich erreichbar (CORS); eine Umsetzung bräuchte einen eigenen Server. Gemäß Auftrag entfällt die Option.
- *Kein Verdoppeln des Spielraums bei abgeschnittenen Teilaufrufen.* `ai()` wiederholt eine abgeschnittene Antwort sonst einmal mit doppeltem `max_tokens`. Für Abschnitts- und Gesamtdurchgang ist das abgeschaltet (`capFixed`), damit die Obergrenzen von 5000 und 9500 Tokens gelten. Vollständig übertragene Punkte einer abgeschnittenen Antwort werden übernommen, der Teil wird als unvollständig wiederholt.
- *Angepasste ältere Tests.* Der Zeitlimit-Test aus 2.4 erwartet jetzt vier statt zwei Versuche (ein Aufruf und drei Wiederholungen, wie in 1.5 verlangt). Die älteren Tests des Einzelaufrufs laufen mit der Option „Ganzes Manuskript in einem Aufruf“, weil die abschnittsweise Begutachtung Standard ist.

## 2. Kernquellen und Ergänzungsquellen

**Ursache in 2.4.** Die Zahl eingeschlossener Studien war unbegrenzt. Die Synthese erhielt alle Studien mit Extraktion, wörtlichen Belegen und Abstract; bei 100 Studien sind das etwa 250 000 Zeichen. Das verlangsamte und verteuerte Synthese, Extraktion und Bewertung und verwässerte den Fokus der Abschnitte.

**Änderungen.**
- Zwei Stufen eingeschlossener Quellen: Kernquellen (`r.core`) erhalten volle Extraktion, methodische Bewertung und Evidenzregister und gehen vollständig in Synthese und Text ein. Ergänzungsquellen erhalten eine Kurzextraktion (Design, Stichprobe, Hauptbefund) in Paketen zu zehn Quellen und erscheinen in Synthese und Text nur als Einzeiler, zitierbar nur für das, was der Einzeiler trägt.
- `maxCore` und `refTarget` je Artikeltyp mit den Standardwerten des Auftrags; änderbar im Konzept (für das Projekt) und unter Einstellungen › Quellenumfang je Artikeltyp. Rangfolge: Projektwert vor Einstellung vor Typvorgabe.
- Deterministische Auswahl nach der dokumentierten Konstante `CORE_WEIGHTS`: nach dem Screening aus Relevanz, Designlabel, Aktualität und Volltext; nach der Extraktion zusätzlich mit Evidenzniveau und methodischer Strenge. Ändert sich dadurch die Zusammensetzung, schlägt die App den Tausch vor und führt ihn erst nach Bestätigung aus.
- Anheften (immer Kern) und Schalter je Quelle; Anzeige „Kernquellen n von höchstens m“ in Screening und Extraktion; die Auswahl wird mit Zeitstempel im Projekt gespeichert.
- Scoping Review, Meta-Research und systematisches Review: kein Ausschluss. Die Synthese erhält Häufigkeiten je Kategorie (Design, Population, Setting, Jahr, Thema) aus der Charting-Tabelle und höchstens `maxCore` (Standard 40) typische Beispielstudien; der Ergebnisteil zitiert Gruppen von Studien.
- Größenschutz: Prompts über 250 000 Zeichen werden stufenweise gekürzt (Abstracts 700, 400, 0 Zeichen, danach wörtliche Belege); die Kürzung steht im Protokoll.
- Etappe Manuskript: „zitierte Quellen n von Richtwert“ bzw. „von höchstens“, wenn die Autorenrichtlinien eine Höchstzahl nennen (etwa „no more than 50 references“). Eine Überschreitung erscheint als Hinweis und als Prüfpunkt im Gesamtdurchgang einer Gutachterrolle.
- Migration: Ältere Projekte behalten alle eingeschlossenen Quellen als Kern, bis die Begrenzung aktiviert wird; nichts wird nachträglich ausgeschlossen.

**Tests.** 120 Studien im narrativen Review: 50 Kern, 70 Ergänzung, Synthese-Prompt unter 250 000 Zeichen, Ergänzungsquellen als Einzeiler; Kurzextraktion in Zehnerpaketen; Größenschutz mit Protokolleintrag; angeheftete Quelle bleibt Kern; Tausch erst nach Bestätigung; Scoping Review mit 150 Studien ohne Ausschluss, mit Häufigkeiten und höchstens 40 Beispielstudien; altes Projekt mit allen Quellen als Kern und aktivierbarer Begrenzung; Erkennung der Grenze aus den Autorenrichtlinien; Zähler und Prüfpunkt im Gesamtdurchgang; Einstellungen und Konzeptfelder.

**Abweichungen.**
- *Ausgabebudget der Kurzextraktion.* Die Kurzextraktion fordert 1500 sichtbare Ausgabe-Tokens je Paket an. Wie bei allen Aufgaben mit Denkstufe „niedrig“ kommt der Spielraum für das Nachdenken des Modells hinzu (2500), sodass die Anfrage `max_tokens` 4000 trägt. Ohne diesen Spielraum bricht ein denkendes Modell die Antwort ab, bevor sichtbarer Text entsteht.
- *Prüfpunkt Literaturgrenze in einer Rolle.* Die Überschreitung prüft genau eine Rolle des Gesamtdurchgangs (Gutachter C, sonst der umfassende Gutachter X, sonst die erste Rolle des Modus), damit derselbe Punkt nicht mehrfach im Revisionsplan erscheint.

## 3. Struktur, Einleitung und Fazit

**Ursache in 2.4.** Das Programm kannte keine Rahmenabschnitte. Die Gliederung hatte kein Rollenfeld; Einleitung und Fazit trugen inhaltsbezogene Überschriften und wurden wie jeder andere Abschnitt behandelt. Die Kohärenzregeln verboten Wiederholung und Ankündigung und verlangten Anschluss und Überleitung, was dem Fazit die Bündelung und der Einleitung den Zielsatz nahm. Die Einleitung wurde vor dem Hauptteil geschrieben, das Fazit erhielt eigene Quellen und führte neue Evidenz ein, und jeder Abschnitt erhielt den ganzen Argumentationsplan.

**Änderungen.**
- Rollenfeld `role` (`opening`, `body`, `methods`, `discussion`, `conclusion`, `lead_in`) und Feld `owns` in Anweisung und JSON-Schema der Synthese, in `applyOutline`, `applyFixedOutline` und als Auswahlfeld in der Gliederung.
- Rahmenüberschriften: Einleitung und Fazit tragen immer „Einleitung“ und „Fazit“ (englisch „Introduction“ und „Conclusions“); unter Einstellungen › Schreiben und Revision wählbar „Fazit“ oder „Schlussfolgerungen“, für Commentary abschaltbar. Alle übrigen Überschriften bleiben inhaltsbezogen.
- `ROLE_RULES` (Wortlaut des Auftrags) direkt nach dem Argumentationsplan im Schreibprompt; `coherenceRules(sec)` setzt den Anschlusssatz nur, wenn ein vorheriger Abschnitt Text hat und die Rolle nicht `opening` ist, und den Überleitungssatz nur, wenn die Rolle nicht `conclusion` ist. Die Ausnahme der Anti-Floskel-Regel für Zielsatz und Rückgriff erscheint nur bei Einleitung und Fazit.
- `argumentBlock` übergibt die eigenen Felder unter „YOUR CONTENT“ und die übrigen unter „CONTEXT, DO NOT RESTATE“; ohne `owns` gilt die Zuordnung nach Rolle.
- Das Fazit erhält nur die Keys, die andere Abschnitte bereits zitieren, und die Regel „Cite only keys that the other sections already cite. Introduce no new source and no new finding.“
- Schreibreihenfolge: Hauptteil und Methodik, Diskussion, Fazit, Einleitung, zuletzt Überleitungen. Für Einleitung und Fazit enthält der Kontext zusätzlich den letzten Absatz jedes Abschnitts; die Grenze steigt von 9000 auf 16 000 Zeichen.
- Gattungsvorgaben (`write`, `outline`) für narrative, scoping, metaresearch, theoretical, ch_intro, ch_methods und ch_discussion im Wortlaut des Auftrags. Bei ausgeschaltetem „Arbeitsablauf beschreiben“ sinkt das Wortziel des Methodenabschnitts auf 120 Wörter; die frei werdenden Wörter gehen anteilig an den Hauptteil.
- `validateOutline(p)` prüft Einleitung an erster und Fazit an letzter Stelle, die Anteile (Einleitung 8 bis 15 %, Fazit 3 bis 8 %), doppelte Funktionen und Ebene-2-Abschnitte ohne übergeordneten Abschnitt. Befunde erscheinen als Warnchip mit „Gliederung automatisch korrigieren“; „Manuskript schreiben“ warnt und startet nach Bestätigung.
- Schalter „nur Überschrift“ je Abschnitt; Ebene-1-Abschnitte mit Unterabschnitten werden standardmäßig Überleitung mit 40 bis 80 Wörtern.
- Der Methodenabschnitt wird über `role === "methods"` erkannt, die Überschrift nur hilfsweise.
- Vorbildartikel: `intro_moves` und `conclusion_moves` in der Einzelanalyse, verallgemeinert über alle Vorbildartikel; sie gehen nur an Einleitung und Fazit, als Orientierung ohne Übernahme von Inhalt oder Wortlaut.
- Nach jeder Revision über `reviseCore` erhält ein Nachbarabschnitt den Hinweis „Übergang prüfen“, sobald sich der erste oder letzte Absatz geändert hat; ein Tipp passt genau den betroffenen Absatz an.

**Tests.** Synthese-Schema mit `role` und `owns` und konventionellen Rahmenüberschriften; Rollen-Fallback für ein Projekt aus 2.4; Schreibreihenfolge; Rollenregeln und Kohärenzsätze in den Prompts von Einleitung, Fazit und Hauptteil; Fazit nur mit bereits zitierten Keys; Literaturbasis-Regel bei inhaltsbezogener Überschrift mit Rolle „methods“ und Wortziel 120; Verteilung des Argumentationsplans; `validateOutline` mit fehlendem Fazit und 25 % Einleitung, automatische Korrektur; Gattungstexte und Schlussüberschrift; Gliederungsoberfläche und Warnung vor dem Schreiben; Übergangshinweis nach Revision; Züge aus Vorbildartikeln.

**Abweichungen.**
- *Rahmen je Format.* Der DFG-Antrag (feste Gliederung nach Vordruck), die Einleitung und das Methodenkapitel einer Dissertation haben keine eigene Einleitung mit Fazit; dort setzt die App keine Rahmenrollen und keine Rahmenüberschriften. Das Diskussionskapitel endet mit einem Fazit, hat aber keine eigene Einleitung. Die Vorgabe „erster Abschnitt opening, letzter conclusion“ gilt für alle anderen Formate.
- *Überschriften alter Projekte.* Ältere Gliederungen erhalten beim Laden die Rollen per Fallback, ihre Überschriften und Wortziele bleiben unverändert. Eine automatische Umbenennung hätte von der Nutzerin bearbeitete Überschriften überschrieben. Wer die Rolle in der Gliederung ändert, erhält die Rahmenüberschrift.
- *Doppelte Funktionen.* Die automatische Korrektur behebt Position und Anteile von Einleitung und Fazit sowie die Ebenen. Doppelte Funktionen meldet sie, korrigiert sie aber nicht, weil nur die Nutzerin entscheiden kann, welcher Abschnitt welche Funktion trägt.
- *Autopilot.* Die Warnung vor dem Schreiben erscheint bei „Manuskript schreiben“. Der Autopilot zeigt keinen Dialog; die Befunde stehen als Warnchip in der Gliederung.
- *Rahmenrolle bei fehlendem Text anderer Abschnitte.* Wird das Fazit geschrieben, bevor ein anderer Abschnitt Text hat, erhält es ausnahmsweise die normale Quellenauswahl, damit kein Abschnitt ohne Quellen entsteht.
- *Angepasste ältere Tests.* Die simulierte Synthese liefert nun eine Gliederung mit fünf Abschnitten und Rollen (Einleitung, zwei Hauptteile, Diskussion, Fazit). Die simulierten Markersätze der Aussagenprüfung stehen deshalb im ersten Hauptteil statt in der Einleitung, weil die Einleitung mit 12 % Anteil verdichtet wird und die Sätze dabei verändert würden. Der Test „Geänderte Aussage“ wählt den ersten Abschnitt, dessen erster Satz eine Zitation trägt.

## 4. Rahmung prüfen und Qualität messbar machen

**Ursache.** Ob das Fazit die Frage der Einleitung beantwortet, prüfte bisher niemand ausdrücklich; Veränderungen an den Prompts ließen sich nicht an einer festen Rubrik messen.

**Änderungen.**
- Klammerprüfung `checkFraming` (Funktion `framingCore`, Profil `framing`: 1500 sichtbare Tokens, Denkstufe niedrig). Sie läuft automatisch am Ende von „Manuskript schreiben“, sobald Einleitung und Fazit Text haben, und auf Knopfdruck „Rahmung prüfen“. Eingabe sind Gliederung, Einleitung und Fazit; Ausgabe das JSON des Auftrags (`aim_statement_present`, `question`, `answer_in_conclusion`, `match`, `new_claims_in_conclusion`, `promise_not_kept`, `instructions_de`) und zusätzlich die Punkte der Rubrik.
- Ohne Modellaufruf erkennt die App Keys im Fazit, die kein anderer Abschnitt zitiert.
- Das Ergebnis erscheint in der Etappe Manuskript als Panel „Rahmung: Einleitung und Fazit“ mit Befund, Frage und Antwort, neuen Aussagen, uneingelösten Ankündigungen, Rubrikpunkten und Anweisungen. „Rahmung überarbeiten“ setzt die Anweisungen über `reviseCore` im betroffenen Abschnitt um (Keys nur im Fazit eingeschlossen) und prüft danach erneut.
- Gesamtdurchgang: Gutachter C und Gutachter X erhalten ausdrücklich den Fokus Aufbau und Rahmung (Trichter der Einleitung, Zielsatz, Überschriftenfolge als Argumentationslinie, Proportionen, Übergänge, Klammer zwischen Einleitung und Fazit, neue Aussagen im Fazit) mit der Rubrik. Eine neue Gutachterrolle entsteht nicht.
- Konstante `FRAMING_RUBRIC` mit den zehn Kriterien des Auftrags, je 0, 1 oder 2 Punkte, höchstens 20; genutzt von Klammerprüfung, Gesamtdurchgang und Qualitätsprüfung.
- Qualitätsprüfung unter Einstellungen › Erweitert: bewertet das aktuelle Manuskript mit der Rubrik (ein Aufruf, bevorzugt mit dem Modell des Zweitgutachtens, falls hinterlegt), speichert Punktwert, Kriterien, Datum, Projekt, Modell und `PROMPT_VERSION`, zeigt alle bisherigen Werte als Tabelle und exportiert sie als CSV.
- Konstante `PROMPT_VERSION = "2.5.0"`, gespeichert mit jedem geschriebenen, verdichteten, ergänzten oder revidierten Abschnitt (auch in dessen Versionen), in jedem Eintrag des KI-Protokolls und im Audit-Export.
- Abstract: Die Schaltfläche „Abstract und Titel“ zeigt einen Hinweis mit „Rahmung prüfen“, solange die Klammerprüfung fehlt oder sich das Manuskript seither geändert hat. `promptAbstract` erhält die Frage aus der Einleitung und die Antwort aus dem Fazit, damit Abstract, Einleitung und Fazit dieselbe Zielformulierung und Kernaussage tragen.
- Migration: Projekte aus früheren Versionen öffnen mit `framing = null`; alte Einträge im KI-Protokoll zeigen „Prompt-Version nicht erfasst“.

**Tests.** Klammerprüfung nach „Manuskript schreiben“ mit Profil und Eingabe; simuliertes Fazit, das die Frage nicht beantwortet, mit Anweisungen und Hinweis; „Rahmung überarbeiten“ über `reviseCore` mit erneuter Prüfung; Hinweis und Rahmung im Abstract; Key nur im Fazit ohne Modellaufruf; Fokus Rahmung für C und X, nicht für A; Qualitätsprüfung mit Punktwert, `PROMPT_VERSION`, Zweitmodell, Tabelle und CSV; Prompt-Version in Abschnitten, Versionen, KI-Protokoll und Audit.

**Abweichungen.**
- *Rubrikpunkte in der Klammerprüfung.* Das JSON der Klammerprüfung enthält zusätzlich das Feld `scores` (ein Wert je Kriterium), weil die Prüfung laut Auftrag `FRAMING_RUBRIC` nutzt. Fehlt das Feld in einer Antwort, bleibt der Rubrikwert leer; der übrige Befund gilt.
- *Gültigkeit der Anweisungen.* Der Hinweis am Abstract vergleicht das ganze Manuskript mit dem Stand der letzten Prüfung. Die Anweisungen der Klammerprüfung und die Frage und Antwort für den Abstract gelten weiter, solange Einleitung und Fazit unverändert sind, auch wenn sich ein Abschnitt des Hauptteils geändert hat. Ändern sich Einleitung oder Fazit, erhält der Abstract stattdessen den letzten Absatz der Einleitung und den ersten Absatz des Fazits.
- *Fehler der automatischen Prüfung.* Scheitert die Klammerprüfung am Ende von „Manuskript schreiben“, bleiben die geschriebenen Abschnitte erhalten; der Fehler steht im Protokoll, und die Prüfung lässt sich auf Knopfdruck wiederholen.

## 5. Tests, Dokumentation, Abgabe

- Alle 71 Tests aus 2.4 bestehen weiter; die angepassten Tests sind in den Abschnitten oben genannt.
- Alle Abnahmepunkte der Teile 1 bis 4 sind als Tests mit simulierten Modellen und Datenbanken umgesetzt (Gruppen „G Abschnittsweise“, „A Sichtbarkeit“, „A Wiederaufnahme“, „A Fehlerbehandlung“, „K Kernquellen“, „K Literatur“, „L Struktur“, „M Rahmung“, „N Selbsttest“).
- Der Selbsttest unter Einstellungen („Offline prüfen“) prüft zusätzlich Rollen-Fallback, `validateOutline`, Kernquellenauswahl und Zusammenführung der Gutachterteile, ohne API-Guthaben.
- `README.md` beschreibt Version 2.5 und enthält den Abschnitt „Begutachtung auf dem iPad“.

## Testergebnis

119 von 119 Prüfungen bestanden (Mock-Tests; Sprachmodelle und Datenbanken simuliert), davon 71 aus Version 2.4 und 48 neu in 2.5: 15 zu Teil 1, 12 zu Teil 2, 12 zu Teil 3, 8 zu Teil 4 und 1 zum Selbsttest. Der Offline-Selbsttest der App umfasst 38 Prüfungen, darunter 5 neue.

Die Tests prüfen Programmlogik und Datenfluss, nicht die wissenschaftliche Qualität realer Modellantworten.
