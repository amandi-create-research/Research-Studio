# Research Studio 2.4

Version 2.4 behebt die Abbrüche bei den Gutachten aus Version 2.3, macht die Modellwahl je Arbeitsschritt sichtbar, beschleunigt die Abläufe und verbessert die Gliederung und den Methodenteil der Manuskripte.

## 1. Gutachten brechen nicht mehr ab

**Ursache in 2.3.** Die Gutachter liefen mit der Denkstufe „hoch“. Während ein Modell nachdenkt, kommt kein sichtbarer Text; nach 240 Sekunden ohne Datenfluss brach die App die Anfrage ab. Bei langen Manuskripten geschah das regelmäßig, sodass kein Gutachten entstand.

**Änderungen.**
- Zeitlimit ohne Datenfluss 900 statt 240 Sekunden (einstellbar 120 bis 1800). Gespeicherte Werte unter 600 Sekunden werden beim Start auf 900 angehoben.
- Gutachten mit Denkstufe „mittel“ und 8000 sichtbaren Ausgabe-Tokens; Herausgebersynthese mit Denkstufe „niedrig“; Synthese und Neuheitsprüfung mit „mittel“.
- Claude-Modelle senden eine kurze Zusammenfassung ihres Nachdenkens mit. Dadurch bleibt die Verbindung aktiv, und die Statusleiste zeigt die verstrichene Zeit („… 95 s, denkt nach“).
- Jedes fertige Gutachten wird sofort gespeichert. Bricht die Verbindung mitten in einem Gutachten ab, übernimmt die App alle vollständig übertragenen Punkte und kennzeichnet das Gutachten als „unvollständig“.
- Fällt ein Gutachter ganz aus, entsteht das Gutachten aus den übrigen. Scheitert die Herausgebersynthese, wird der Revisionsplan direkt aus den Gutachterpunkten gebildet. Die Begutachtung bricht nur ab, wenn kein einziger Gutachter antwortet.
- Die Schaltfläche „Nur diese Gutachten wiederholen“ ruft ausschließlich fehlgeschlagene oder unvollständige Gutachter erneut auf.
- Neuer Begutachtungsmodus „Einzelgutachten (schnell)“: ein umfassender Gutachter wie in Version 2.2, ohne zusätzliche Herausgeberanfrage. Standard im Arbeitsmodus „Schnell“.

## 2. Modell je Arbeitsschritt

Unter Einstellungen › Sprachmodelle steht eine Tabelle mit elf Arbeitsschritten (Fragestellung, Suchstrategie, Titel-Vorscreening, Screening, Extraktion und Bewertung, Evidenzregister, Synthese, Manuskript, Aussagenprüfung, Gutachten, Revision). Für jeden Schritt ist das Modell frei wählbar; daneben steht die Empfehlung.

Drei Voreinstellungen füllen alle Schritte auf einmal:

| Voreinstellung | Planung und Text | Gutachten | Screening und Prüfung |
|---|---|---|---|
| Ausgewogen (empfohlen) | Claude Opus 5.5 | Claude Opus 5.5 | Claude Sonnet 5.5, Titel mit Haiku 5.5 |
| Höchste Qualität | Claude Fable 5.2 | Claude Fable 5.2 | Claude Sonnet 5.5 |
| Schnell und sparsam | Claude Sonnet 5.5 | Claude Sonnet 5.5 | Claude Haiku 5.5 und Sonnet 5.5 |

Ist nur ein OpenAI-Schlüssel hinterlegt, gelten die entsprechenden OpenAI-Modelle. Rangfolge beim Routing: Modell einer Einzelaufgabe (Erweitert) vor Modell des Arbeitsschritts vor Grundeinstellung. Bestehende Einstellungen aus 2.3 bleiben gültig, bis eine Voreinstellung gewählt wird.

## 3. Schnellere Abläufe

- Die Gutachter arbeiten parallel statt nacheinander. Bei zwei Gutachtern halbiert sich die Wartezeit ungefähr.
- Extraktion, methodische Bewertung und Aussagenprüfung laufen mit drei statt zwei gleichzeitigen Anfragen.
- Modus „Wissenschaftlich“: keine KI-Strukturierung des Evidenzregisters und kein GRADE mehr; beides läuft nur noch im Modus „Einreichung“. Das wörtlich belegte Evidenzregister aus der Extraktion bleibt erhalten.
- Geringere Denkstufen bei Synthese, Neuheitsprüfung, Gutachten und Herausgebersynthese.

## 4. Inhaltsbezogene Überschriften

- Die Formatvorlage jedes Artikeltyps gilt nur noch als Abfolge argumentativer Funktionen. Ihre Bezeichnungen (etwa „Why it matters now“) dürfen nicht als Überschriften erscheinen.
- Die Synthese verlangt Überschriften, die die Aussage oder den Befund des Abschnitts benennen, sodass die Folge der Überschriften allein die Argumentationslinie zeigt. Konventionelle Überschriften (Einleitung, Methoden, Ergebnisse, Diskussion) nur dort, wo Artikeltyp oder Zeitschrift sie verlangen.

## 5. Literaturbasis statt Prozessprotokoll

Ist „Arbeitsablauf beschreiben“ ausgeschaltet (Standard):
- Der Methodenteil fasst die Literaturgrundlage in höchstens drei allgemeinen Sätzen im akademischen Stil zusammen: genutzte Datenbanken, Publikationszeitraum, inhaltlicher Fokus. Keine Trefferzahlen, kein Screening- oder Extraktionsprotokoll.
- Im gesamten Text, auch in den Limitationen, erscheinen keine Hinweise auf künstliche Intelligenz, auf Zahl oder Auswahl der Datenbanken, auf nur als Abstract verfügbare Quellen oder auf den Prüfstatus einzelner Passagen. Limitationen betreffen die Evidenz und die Argumentation.
- Die Gutachter werten diese Punkte im Arbeitsentwurf nicht als Mangel. Im Modus „Einreichung“ bleibt methodische Transparenz Gegenstand der Begutachtung.

Mit „Arbeitsablauf beschreiben“ erhält der Methodenteil weiterhin das vollständige Suchprotokoll.

## Tests

71 von 71 Prüfungen bestanden (Mock-Tests; Sprachmodelle und Datenbanken simuliert). Neu in 2.4:

- Gutachten mit Denkstufe „mittel“, 14000 angeforderten Tokens, zusammengefasster Denkanzeige und 900 s Zeitlimit.
- Gutachter arbeiten parallel (Anfragen überlappen zeitlich).
- Ausfall eines Gutachters: Gutachten aus dem anderen, Revisionsplan direkt, Aufgabe abgeschlossen, Wiederholen-Schaltfläche sichtbar.
- Wiederholen ruft nur den ausgefallenen Gutachter auf; danach Herausgebersynthese über beide.
- Verbindungsabbruch mitten im Gutachten: vollständige Punkte gespeichert und als unvollständig gekennzeichnet.
- Einzelgutachten mit einem Aufruf und Revisionsplan ohne Herausgeberanfrage.
- Modus „Wissenschaftlich“ ohne KI-Register und GRADE; Modus „Einreichung“ mit beidem.
- Überschriftenregeln in Synthese- und Formatvorgaben; Arbeitsentwurf-Regeln im Schreibprompt; Literaturbasis in drei Sätzen im Methodenteil.
- Modell je Arbeitsschritt: elf Schritte, drei Voreinstellungen, Rangfolge Einzelaufgabe vor Arbeitsschritt vor Voreinstellung.

Die Tests prüfen Programmlogik und Datenfluss, nicht die wissenschaftliche Qualität realer Modellantworten.
