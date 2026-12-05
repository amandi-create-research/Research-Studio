/* MOCK LAYER. Simulated responses of the language-model APIs (Anthropic, OpenAI) and of the literature services
   (OpenAlex, Semantic Scholar, Unpaywall, Crossref). Nothing here is a live call; results of tests that use these mocks
   are mock results and say nothing about the scientific quality of real model output. */
const { records: FIX, sentences: SENT } = require("./fixtures.cjs");
const wc = (s) => (String(s || "").replace(/\[(n?)@[^\]]*\]/g, "").match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || []).length;
const firstSentences = (t) => String(t).split(/(?<=[.!?])\s+/).filter(Boolean);

function kindOf(prompt) {
  const k = [
    /* v2.6: grouped section review (all reviewers in one call) and second passes with another model */
    [/REVIEW SCOPE: SECTION GROUP/, "reviewer"], [/SECOND OPINION: A first check judged/, "claims_recheck"], [/SECOND LOOK: A first screening/, "screen_recheck"], [/SECOND EXTRACTION: In a first extraction/, "extract_recheck"],
    [/TASK: Check the frame of the manuscript/, "framing"], [/TASK: Score the frame of the manuscript/, "quality"],
    [/meticulous managing editor/, "verify"], [/A check of the revised section found/, "repair"], [/TASK: Revise the section/, "revise"],
    [/TASK: Condense this section/, "condense"], [/Expand it to about/, "expand"], [/TASK: Write the section/, "write"],
    [/You are Reviewer ([ABCX]) \(/, "reviewer"], [/You are the handling editor/, "editor"], [/Fact-check each CLAIM/, "claims"], [/Classify each SENTENCE/, "classify"],
    [/Audit the novelty of the planned manuscript/, "novelty"], [/Produce an analytic synthesis, an argument plan/, "synthesis"], [/preliminary GRADE assessment/, "grade"],
    [/Give a preliminary appraisal of each study/, "appraise"], [/Structure the evidence findings below/, "ledger"], [/Extract study data for an evidence table/, "extract"], [/TASK: Short extraction of supplementary sources/, "extract_short"],
    [/Screen each record by title and abstract/, "screen"], [/Pre-screen by TITLE only/, "titlescreen"], [/Design a transparent, reproducible literature search/, "strategy"],
    [/The search is too (broad|narrow)/, "calibrate"], [/Sharpen the research question/, "konzept"], [/Condense this abstract/, "abscondense"], [/title_suggestions/, "abstract"], [/Extract the formal requirements for a manuscript/, "journal"],
    [/Check the manuscript against the/, "reporting"], [/Antworte nur mit dem Wort OK/, "ping"], [/Answer the QUESTION using only the PASSAGES/, "ask"],
  ].find(([re]) => re.test(prompt));
  return k ? k[1] : "other";
}
function sourcesFromPrompt(prompt) {
  const out = new Map(); const re = /\[(R\d+)\] [^\n]*\n((?: {2}[^\n]*\n?)*)/g; let m;
  while ((m = re.exec(prompt))) { const ab = (m[2].match(/ {2}Abstract: ([^\n]+)/) || [])[1] || (m[2].match(/ {2}Findings: ([^\n]+)/) || [])[1]; if (ab && ab !== "–" && !out.has(m[1])) out.set(m[1], firstSentences(ab)); }
  return out;
}
function condense(text, budget) {
  let paras = text.split(/\n\s*\n/).map((p) => firstSentences(p));
  const total = () => wc(paras.map((p) => p.join(" ")).join("\n\n"));
  /* like a careful editor: first drop repeated statements, never a distinct claim */
  const seen = new Set();
  for (let pi = 0; pi < paras.length && total() > budget; pi++) for (let si = paras[pi].length - 1; si >= 0 && total() > budget; si--) { const k = paras[pi][si].replace(/\s*\[n?@[^\]]*\]/g, "").toLowerCase(); if (seen.has(k) && paras[pi].length > 1) paras[pi].splice(si, 1); else seen.add(k); }
  let guard = 0;
  while (total() > budget && guard++ < 500) {
    let best = null; paras.forEach((p, pi) => p.forEach((s, si) => { if (!best || wc(s) > wc(paras[best[0]][best[1]])) best = [pi, si]; }));
    if (!best) break; const t = paras[best[0]][best[1]].split(" "); const idx = t.findIndex((w, j) => j > 1 && j < t.length - 2 && !/[[\]@;.]/.test(w)); if (idx < 0) break; t.splice(idx, 1); paras[best[0]][best[1]] = t.join(" ");
  }
  return paras.filter((p) => p.length).map((p) => p.join(" ")).join("\n\n");
}
function fixIndex(title) { const m = String(title).match(/Testdatensatz (\d\d)/); return m ? Number(m[1]) - 1 : -1; }
const TYPE_TO_SEV = (i) => ["major", "minor"][i] || "minor";

function makeResponder(state) {
  return function respond(prompt) {
    const kind0 = kindOf(prompt); const recheck = /_recheck$/.test(kind0);
    /* a second pass answers in the format of the first pass */
    const kind = recheck ? kind0.replace(/_recheck$/, "") : kind0;
    const cur = (prompt.match(/<<<\n([\s\S]*?)\n>>>/) || [])[1] || "";
    const sec = (prompt.match(/CURRENT TEXT OF THE SECTION "([^"]+)"/) || [])[1] || (prompt.match(/Write the section "([^"]+)"/) || [])[1] || (prompt.match(/^SECTION: (.+)$/m) || [])[1] || "";
    const role = (prompt.match(/You are Reviewer ([ABCX]) \(/) || [])[1] || "";
    state.calls.push({ kind: kind0, sec, role, len: prompt.length, prompt });
    switch (kind) {
      case "ping": return "OK";
      case "konzept": return JSON.stringify({ refined_question: state.question || "Testfrage", framework: "PEO", elements: [{ label: "Population", value: "Menschen mit lebenslanger kognitiver Beeinträchtigung" }], objectives: ["These entwickeln"], inclusion: ["Menschen mit intellektueller Beeinträchtigung", "Demenz oder kognitiver Abbau"], exclusion: ["Tierstudien"], notes_de: "Testantwort." });
      case "strategy": return JSON.stringify({ blocks: [{ name: "Population", terms: ['"Intellectual Disability"[MeSH Terms]', '"intellectual disability"[tiab]', '"Down syndrome"[tiab]', '"learning disability"[tiab]'] }, { name: "Demenz und kognitiver Abbau", terms: ['"Dementia"[MeSH Terms]', '"dementia"[tiab]', '"cognitive decline"[tiab]'] }, { name: "Vorhersagemodelle", terms: ['"prediction model"[tiab]', '"risk prediction"[tiab]', '"prognostic model"[tiab]'] }], date_from: "", date_to: "", rationale_de: "Testantwort." });
      case "calibrate": return JSON.stringify({ blocks: [{ name: "Population", terms: ['"Intellectual Disability"[MeSH Terms]', '"intellectual disability"[tiab]', '"Down syndrome"[tiab]', '"learning disability"[tiab]', '"developmental disability"[tiab]'] }, { name: "Demenz und kognitiver Abbau", terms: ['"Dementia"[MeSH Terms]', '"dementia"[tiab]', '"cognitive decline"[tiab]'] }, { name: "Vorhersagemodelle", terms: ['"prediction model"[tiab]', '"risk prediction"[tiab]', '"prognostic model"[tiab]'] }], change_de: "Synonyme ergänzt (Test)." });
      case "screen": {
        if (state.truncateNextScreen) { state.truncateNextScreen = false; return '[{"key": "R1", "decision": "include", "relevance": 5, "design": "x", "reason_de": "ok"}, {"key": "R2", "decis'; }
        const items = [...prompt.matchAll(/^\[(R\d+)\] ([^|]+)\|/gm)].map((m) => ({ key: m[1], title: m[2] }));
        return JSON.stringify(items.map((x) => { const i = fixIndex(x.title); return { key: x.key, decision: state.screenUnsure && !recheck && i === 0 ? "unsure" : i >= 0 && i < 11 ? "include" : "exclude", relevance: i >= 0 ? 5 : 1, design: i >= 0 ? "study" : "", reason_de: i >= 0 ? "passt zur Frage" : "anderes Thema" }; }));
      }
      case "extract": {
        const blocks = prompt.split("=== [").slice(1);
        return JSON.stringify(blocks.map((b) => {
          const key = b.match(/^(R\d+)\]/)[1]; const i = fixIndex(b); const ab = (b.match(/\[A \| Abstract\] ([^\n]+)/) || [])[1] || ""; const ss = firstSentences(ab);
          const lvl = (FIX[i] || {})._level || "other"; const des = (FIX[i] || {})._design || "other";
          const ev = i === 3 && !(recheck && state.recheckFixes) ? [{ claim: "x", quote: "This passage does not appear in the source text at all.", passage: "A" }] : [{ claim: "Kernbefund", quote: (ss[0] || "").replace(/\.$/, ""), passage: "A" }, { claim: "Zweiter Befund", quote: (ss[1] || "").replace(/\.$/, ""), passage: "A" }];
          return { key, design: des, evidence_level: lvl, rigour: 3, rigour_notes: "Test", setting: "community", sample: "N = " + (50 + i * 10) + " adults", population_detail: "adults with intellectual disability", intervention_or_concept: "dementia risk prediction", comparator: "none", outcomes_measures: "cognitive decline", main_findings: ss[0] || "", limitations: "small sample", relevance_de: "zentral", evidence: ev };
        }));
      }
      case "extract_short": {
        const blocks = prompt.split("=== [").slice(1);
        return JSON.stringify(blocks.map((b) => { const key = b.match(/^(R\d+)\]/)[1]; const ab = (b.match(/Abstract: ([^\n]+)/) || [])[1] || ""; return { key, design: "cohort study", evidence_level: "cohort", sample: "N = 40 adults", main_findings: (firstSentences(ab)[1] || firstSentences(ab)[0] || "not reported").replace(/\.$/, "") }; }));
      }
      case "appraise": {
        const blocks = prompt.split("=== [").slice(1);
        return JSON.stringify(blocks.map((b) => {
          const key = b.match(/^(R\d+)\]/)[1]; const scale = (b.match(/ANSWER SCALE: ([^\n]+)/) || [])[1].split(" | "); const ids = [...b.matchAll(/^((?:D|Q|I|S|A)\d+): /gm)].map((m) => m[1]);
          const ab = (b.match(/\[A \| Abstract\] ([^\n]+)/) || [])[1] || ""; const q = (firstSentences(ab)[0] || "").replace(/\.$/, "");
          return { key, domains: ids.map((id, j) => ({ id, judgment: j === 0 && /PROBAST/.test(b) ? "high" : j === 1 ? "not-a-valid-value" : scale[0], rationale_de: "Testbegründung", quote: j === 0 ? q : "", passage: "A" })) };
        }));
      }
      case "ledger": {
        const ids = [...prompt.matchAll(/^(F[0-9a-z]+) \| (R\d+) \|/gm)].map((m) => m[1]);
        return JSON.stringify(ids.map((id, i) => ({ id, type: "empirical", theme: i % 2 ? "Vorhersagemodelle" : "Unterrepräsentation", qualification: "kleine Stichprobe", conflicts_with: i === 0 && ids[1] ? [ids[1]] : [] })));
      }
      case "novelty": {
        const keys = [...new Set([...prompt.matchAll(/^\[(R\d+)\]/gm)].map((m) => m[1]))];
        return JSON.stringify({ closest: [{ keys: keys.slice(0, 2), similarity: "medium", overlap_de: "Beschreiben den Ausschluss aus Kohorten.", difference_de: "Verbinden ihn nicht mit der Validität von Vorhersagemodellen." }], established: [{ text_de: "Menschen mit intellektueller Beeinträchtigung werden häufig ausgeschlossen.", keys: keys.slice(0, 1) }], prior_arguments: [], unresolved: [{ text_de: "Wie stark verzerrt der Ausschluss die Kalibrierung?", kind: "methodological", keys: keys.slice(1, 2) }], redundancy: { level: "low", reason_de: "Keine Arbeit verbindet beide Stränge." }, alternatives: ["Messprobleme statt Stichprobenausschluss"], objections: ["Kleine Validierungsstichproben"], contribution_de: "Die Arbeit zeigt, dass der Ausschluss die externe Validität von Vorhersagemodellen systematisch begrenzt.", differentiation: "sufficient", gap_basis_de: "Beruht auf berichteten Ausschlusskriterien, nicht auf geringer Trefferzahl.", options: [] });
      }
      case "synthesis": {
        const keys = [...new Set([...prompt.matchAll(/^\[(R\d+)\]/gm)].map((m) => m[1]))];
        const total = Number((prompt.match(/summing to about (\d+)/) || [])[1]) || 1200;
        const fixed = /PRESCRIBED OUTLINE/.test(prompt);
        /* v2.5: the default outline carries roles and the parts of the argument plan (owns); custom headings come without roles (fallback) */
        const heads = state.outlineHeads || ["Introduction", "Why underrepresentation matters now", "Evidence: what excluded populations do to prediction models", "Objections and implications", "Conclusions"];
        const roles = state.outlineHeads ? null : ["opening", "body", "body", "discussion", "conclusion"];
        const owns = { opening: ["established", "problem", "question", "thesis"], body: ["support", "counter"], discussion: ["contribution", "limitations"], conclusion: ["question", "implications"] };
        const share = state.outlineHeads ? [0.2, 0.25, 0.35, 0.2] : [0.12, 0.28, 0.35, 0.19, 0.06];
        return JSON.stringify({ themes: [{ title: "Ausschluss aus Kohorten", summary: "Ausschluss ist häufig [@" + keys[0] + "].", keys: keys.slice(0, 3) }, { title: "Validität der Modelle", summary: "Kalibrierung ist schlecht [@" + keys[1] + "].", keys: keys.slice(1, 4) }],
          contradictions: [{ text: "Rekalibrierung hilft wenig [@" + keys[1] + "].", keys: [keys[1]] }], gaps: [{ text: "Kaum Entwicklungsstudien mit dieser Population [@" + keys[6 % keys.length] + "].", keys: [keys[6 % keys.length]] }], research_gap_statement: "Lücke [@" + keys[0] + "].",
          argument: { established: [{ text: "Ausschluss ist dokumentiert", keys: [keys[0]] }], problem: "Validität unklar", question: "Wie wirkt der Ausschluss?", thesis: "Der Ausschluss begrenzt die Validität.", support: [{ text: "Schlechte Kalibrierung", keys: [keys[1]] }], counter: [{ text: "Messprobleme", keys: [keys[2]] }], contribution: "Verknüpfung beider Stränge", implications: "Einschluss und Validierung", limitations: "Wenige Studien" },
          terms: [{ term: "intellectual disability", abbr: "ID", definition: "lebenslange kognitive Beeinträchtigung" }],
          outline: fixed ? [] : heads.map((hd, i) => Object.assign({ heading: hd, level: 1, purpose_de: "Zweck " + (i + 1), function: "function " + (i + 1), target_words: Math.round(total * share[i]), keys: keys.slice(i * 2, i * 2 + 3) }, roles ? { role: roles[i], owns: owns[roles[i]] } : {})),
          journals: [{ name: "Journal of Intellectual Disability Research", why_de: "Test" }], notes_de: "Test" });
      }
      case "grade": { const n = (prompt.match(/^T\d+:/gm) || []).length; return JSON.stringify(Array.from({ length: n }, (x, i) => ({ id: "T" + (i + 1), certainty: "low", start: "low", domains: { risk_of_bias: "kleine Stichproben", inconsistency: "gering", indirectness: "teilweise", imprecision: "breit", publication_bias: "unklar", upgrading: "" } }))); }
      case "write": {
        const target = Number((prompt.match(/about (\d+) words and never more than/) || [])[1]) || 200;
        const src = sourcesFromPrompt(prompt.split("SOURCES:\n")[1] || prompt); const keys = [...src.keys()];
        const overshoot = state.overshootSection && sec === state.overshootSection;
        const want = Math.round(target * (overshoot ? 1.45 : 0.97)); const paras = [[], [], []]; let n = 0, i = 0;
        if (state.markersIn && sec === state.markersIn) {
          paras[0].push("This perspective proceeds in four steps."); paras[0].push("Underrepresentation is the main reason why prediction models fail in this group."); paras[0].push("Roughly a third of adults with intellectual disability develop dementia before the age of sixty.");
          if (keys[1]) { paras[1].push("Prediction models are always invalid for people with intellectual disability [@" + keys[1] + "]."); paras[1].push("Recalibration fully resolved the poor calibration [@" + keys[1] + "]."); }
          n = paras.flat().reduce((a, s) => a + wc(s), 0);
        }
        if (!keys.length) {
          /* no source material in the prompt (e.g. a methods section with the literature basis): plain description without citations */
          const plainS = ["The literature was identified through searches in bibliographic databases and by checking reference lists.", "Titles and abstracts were screened against predefined eligibility criteria.", "Design, sample and main findings of each included study were extracted into a structured table.", "Methodological quality was appraised with a design-specific checklist.", "Findings were grouped by theme and compared across designs.", "Contradictory results were examined with respect to sample and measurement.", "The certainty of the evidence was rated for each central finding.", "Studies published in English or German were eligible."];
          for (let j = 0; j < plainS.length && n + wc(plainS[j]) <= Math.max(want, wc(plainS[0])); j++) { paras[j % 2].push(plainS[j]); n += wc(plainS[j]); }
        }
        while (keys.length && n < want && i < 300) { const k = keys[i % keys.length]; const ss = src.get(k); const s0 = ss[Math.floor(i / keys.length) % ss.length].replace(/\.$/, "") + " [@" + k + "]."; if (n + wc(s0) > want && n > 0) break; paras[i % 3].push(s0); n += wc(s0); i++; }
        return paras.filter((p) => p.length).map((p) => p.join(" ")).join("\n\n");
      }
      case "condense": { const budget = Number((prompt.match(/may have at most (\d+) words/) || [])[1]); return condense(cur, Math.round(budget * 0.97)); }
      case "expand": return cur + "\n\nA further qualification follows from the design of the studies [@" + ((cur.match(/@(R\d+)/) || [])[1] || "R1") + "].";
      case "revise": {
        if (state.reviseOverride) { const o = state.reviseOverride(cur, prompt); if (o != null) return o; }
        const ps = cur.split(/\n\s*\n/); const k = (cur.match(/@(R\d+)/) || [])[1] || "R1";
        ps[0] = ps[0].replace(/^(\S+)/, "Notably, $1");
        ps[ps.length - 1] += " The statement is now qualified with respect to design and sample size [@" + k + "].";
        return ps.join("\n\n");
      }
      case "repair": return cur.replace("Notably, ", "Importantly, ");
      case "verify": {
        const n = ((prompt.split("REVIEWER POINTS THAT HAD TO BE ADDRESSED:\n")[1] || "").split("\n\nTEXT BEFORE")[0].match(/^\d+\. /gm) || [1]).length;
        state.verifyCount = (state.verifyCount || 0) + 1; const firstPartial = state.verifyPartialOnce && !state.verifyPartialDone; if (firstPartial) state.verifyPartialDone = true;
        return JSON.stringify({ points: Array.from({ length: n }, (x, i) => ({ n: i + 1, status: firstPartial && i === 0 ? "partial" : "resolved", note_de: "geprüft" })), content_lost: [], new_redundancy: [], language_problems: [], citation_problems: [], weakened: state.verifyWeakened || [], summary_de: "Prüfung abgeschlossen." });
      }
      case "reviewer": {
        const scope = /REVIEW SCOPE: ONE SECTION/.test(prompt) ? "section" : /REVIEW SCOPE: SECTION GROUP/.test(prompt) ? "group" : /REVIEW SCOPE: MANUSCRIPT MAP/.test(prompt) ? "global" : "whole";
        const plain = (t) => String(t || "").replace(/\s*\[n?@[^\]]*\]/g, "").split(/\s+/).filter(Boolean);
        if (scope === "group") {
          /* v2.6 group pass for all reviewers: as in 2.5, only reviewer A or X finds something, only in the first section of the manuscript */
          const roles = [...((prompt.split("FOCI:\n")[1] || "").split("\n\n")[0].matchAll(/^- ([ABCX]): /gm))].map((m) => m[1]);
          const secs = [...prompt.matchAll(/^SECTION UNDER REVIEW: (.+?) \[role:[^\n]*\nSECTION TEXT:\n<<<\n([\s\S]*?)\n>>>/gm)].map((m) => ({ head: m[1], text: m[2] }));
          state.groupCalls = (state.groupCalls || []).concat([{ roles, secs: secs.map((x) => x.head) }]);
          const ro = roles.find((r) => r === "A" || r === "X");
          if (/This is the first section of the manuscript\./.test(prompt) && ro && secs.length) return JSON.stringify({ issues: [{ role: ro, section: secs[0].head, severity: "minor", clear: true, quote: plain(secs[0].text).slice(0, 8).join(" "), issue_de: "Kausale Formulierung gleich zu Beginn des Abschnitts.", rationale_de: "Abschnittsbefund " + ro, suggestion_de: "Assoziativ formulieren.", criterion: "" }] });
          return JSON.stringify({ issues: [] });
        }
        if (scope === "section") {
          /* section pass: only reviewers A and X find something, and only in the first section; its quote overlaps the first point of the global pass */
          const text = (prompt.match(/SECTION TEXT:\n<<<\n([\s\S]*?)\n>>>/) || [])[1] || "";
          if (/This is the first section of the manuscript\./.test(prompt) && (role === "A" || role === "X")) return JSON.stringify({ issues: [{ severity: "minor", clear: true, quote: plain(text).slice(0, 8).join(" "), issue_de: "Kausale Formulierung gleich zu Beginn des Abschnitts.", rationale_de: "Abschnittsbefund " + role, suggestion_de: "Assoziativ formulieren.", criterion: "" }] });
          return JSON.stringify({ issues: [] });
        }
        const body = scope === "global" ? (prompt.split("MANUSCRIPT MAP:\n<<<\n")[1] || "") : (prompt.split("MANUSCRIPT:\n<<<\n")[1] || "");
        const heads = scope === "global" ? [...body.matchAll(/^#{2,3} (.+?) \[role: /gm)].map((m) => m[1].trim()) : [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
        const firstText = scope === "global" ? (body.split(/^#{2,3} .+? \[role: [^\n]*\n/m)[1] || "").split("\n\n")[0] : "";
        const h0 = heads[0] || "Introduction", h1 = heads[1] || h0, h2 = heads[2] || h1;
        const I = { X: [["major", true, h0, "These und Beitrag gegenüber früheren Arbeiten schärfen."], ["minor", true, h1, "Redundanz zwischen zwei Absätzen."], ["minor", false, h2, "Gegenposition zu knapp."]], A: [["major", true, h0, "Kausale Formulierung trotz Beobachtungsdaten."], ["minor", true, h1, "Methodische Transparenz der Literaturauswahl fehlt."]], B: [["major", true, h0, "Beitrag gegenüber früheren Arbeiten zu wenig abgegrenzt."], ["minor", false, h2, "Gegenposition zu knapp."]], C: [["minor", true, h1, "Redundanz zwischen zwei Absätzen."], ["optional", false, h2, "Ton glätten."]] }[role];
        /* v2.6: a request to soften a claim without naming a misstatement (reviewer B, global pass) */
        if (state.softenPoint && role === "B" && scope === "global") I.push(["major", true, h0, "Bitte stärker einschränken: Die zentrale These ist zu deutlich formuliert."]);
        return JSON.stringify({ verdict_de: "Gutachten " + role, recommendation: "major revision", issues: I.map(([sv, cl, s, t], i) => ({ severity: sv, clear: cl, section: s, quote: i === 0 && firstText ? plain(firstText).slice(0, 12).join(" ") : "", issue_de: t, rationale_de: "Begründung " + role, suggestion_de: "Konkreter Vorschlag " + role, criterion: role === "A" && sv === "minor" ? "PRISMA 2020 item 7" : "" })) });
      }
      case "editor": {
        const rows = [...prompt.matchAll(/^([ABC]\d+) \| ([ABC]) \| (\w+)[^|]*\| ([^|]+) \|/gm)].map((m) => ({ id: m[1], sec: m[4].trim() }));
        const by = Object.fromEntries(rows.map((r) => [r.id, r.sec]));
        /* v2.6: the editor follows the DO NOT CHANGE rule for requests to soften a claim */
        const soft = /DO NOT CHANGE: Move the following comments/.test(prompt) ? [...prompt.matchAll(/^([ABC]\d+) \| [^\n]*stärker einschränken[^\n]*$/gm)].map((m) => m[1]) : [];
        if (soft.length) return JSON.stringify({ summary_de: "Herausgebersynthese.", recommendation: "minor revision", plan: [{ from: ["A1"], priority: 1, severity: "major", clear: true, section: by.A1 || "", quote: "", issue_de: "Kausale Sprache vermeiden.", suggestion_de: "Assoziativ formulieren." }], conflicts: [], do_not_change: [{ ids: soft, reason_de: "Bitte um Abschwächung ohne konkrete Fehlaussage." }] });
        return JSON.stringify({ summary_de: "Herausgebersynthese.", recommendation: "major revision", plan: [{ from: ["A1", "B1"], priority: 1, severity: "major", clear: true, section: by.A1 || "", quote: "", issue_de: "These schärfen und kausale Sprache vermeiden.", suggestion_de: "Assoziativ formulieren." }, { from: ["A2", "C1"], priority: 2, severity: "minor", clear: true, section: by.C1 || "", quote: "", issue_de: "Redundanz entfernen.", suggestion_de: "Zweiten Absatz straffen." }, { from: ["B2"], priority: 3, severity: "minor", clear: false, section: by.B2 || "", quote: "", issue_de: "Gegenposition ausführen.", suggestion_de: "Kurz ergänzen." }], conflicts: [{ ids: ["B2", "C2"], description_de: "B will die Gegenposition ausbauen, C den Abschnitt kürzen.", recommendation_de: "Kurz ausbauen, an anderer Stelle kürzen." }], do_not_change: [{ ids: ["C2"], reason_de: "Ton ist angemessen." }] });
      }
      case "claims": {
        const claims = [...prompt.split("CLAIMS:\n")[1].matchAll(/^(\S+) \| keys: ([^|]+) \| (.+)$/gm)].map((m) => ({ id: m[1], key: m[2].split(",")[0].trim(), s: m[3] }));
        const src = prompt.split("CLAIMS:\n")[0];
        return JSON.stringify(claims.map((c) => {
          const plain = c.s.replace(/\s*\[n?@[^\]]*\]/g, "").replace(/\.$/, "").trim();
          /* v2.6: verdicts set by a test for marked sentences */
          /* v2.6: a test can let the second verdict differ from the first */
          if (recheck && state.recheckVerdict) return { id: c.id, verdict: state.recheckVerdict, claim_type: "empirical", flags: [], key: c.key, passage_id: "", passage: "", comment_de: "Zweitprüfung" };
          const ov = (state.claimVerdicts || []).find(([m]) => c.s.includes(m));
          if (ov) return Object.assign({ id: c.id, claim_type: "empirical", flags: [], key: c.key, passage_id: "", passage: "", comment_de: "Testurteil" }, ov[1]);
          if (/always invalid/.test(c.s)) return { id: c.id, verdict: "supported", claim_type: "empirical", flags: [], key: c.key, passage_id: "A", passage: "Prediction models are always invalid for this group", comment_de: "stützt" };
          if (/fully resolved/.test(c.s)) return { id: c.id, verdict: "contradicted", claim_type: "empirical", flags: ["conflict"], key: c.key, passage_id: "A", passage: "Recalibration improved discrimination only modestly", comment_de: "Quelle widerspricht" };
          if (src.includes(plain)) return { id: c.id, verdict: "supported", claim_type: "empirical", flags: [], key: c.key, passage_id: "A", passage: plain, comment_de: "wörtlich in der Quelle" };
          return { id: c.id, verdict: "unverifiable", claim_type: "empirical", flags: [], key: c.key, passage_id: "", passage: "", comment_de: "nicht in den Passagen" };
        }));
      }
      case "classify": {
        const items = [...prompt.split(/SENTENCES[^\n]*:\n/)[1].split("\n\n")[0].matchAll(/^(\S+) \| (?:[a-z_]+ \| )?(.+)$/gm)].map((m) => ({ id: m[1], s: m[2] }));
        return JSON.stringify(items.map((x) => /proceeds in four steps/.test(x.s) ? { id: x.id, claim_type: "none", needs_source: false, marked: false } : /main reason why/.test(x.s) ? { id: x.id, claim_type: "interpretative", needs_source: false, marked: false, contested: true } : /Roughly a third/.test(x.s) ? { id: x.id, claim_type: "empirical", needs_source: true, marked: false } : { id: x.id, claim_type: "interpretative", needs_source: false, marked: true }));
      }
      case "abstract": return JSON.stringify({ title_suggestions: ["Titel A", "Titel B", "Titel C"], abstract: ("This perspective argues that the exclusion of people with lifelong cognitive impairment limits the validity of prediction models. ").repeat(5).trim(), keywords: ["intellectual disability", "dementia", "prediction models", "external validity"] });
      case "abscondense": { const max = Number((prompt.match(/at most (\d+) words/) || [])[1]); return cur.split(" ").slice(0, max - 5).join(" ") + "."; }
      case "journal": return JSON.stringify({ article_type: "Perspective", word_limit: 1300, abstract_limit: 150, abstract_structure: "unstructured", structure: null, declarations: ["coi", "funding", "ai", "data"], reporting: null, reference_style: "APA 7", notes_de: "Testprofil." });
      case "reporting": {
        const items = [...prompt.split("ITEMS:\n")[1].split("\n\n")[0].matchAll(/^(\w+): /gm)].map((m) => m[1]);
        const ms = (prompt.split("MANUSCRIPT:\n<<<\n")[1] || ""); const real = (ms.match(/\n([A-Z][^\n.]{30,120})\b/) || [])[1] || "";
        return JSON.stringify(items.map((id, i) => ({ item: id, status: i === 2 ? "not reported" : "reported", section: "Introduction", quote: i === 0 ? real.split(" ").slice(0, 8).join(" ") : "", note_de: "" })));
      }
      case "ask": return "Antwort [Q1].";
      case "framing": {
        /* v2.5 framing check; state.framingNo simulates a conclusion that does not answer the question of the opening */
        const co = (prompt.match(/CONCLUDING SECTION "([^"]+)"/) || [])[1] || "Conclusions";
        if (state.framingNo) return JSON.stringify({ aim_statement_present: true, question: "Begrenzt der Ausschluss von Menschen mit intellektueller Beeinträchtigung die Validität der Vorhersagemodelle?", answer_in_conclusion: "", match: "no",
          new_claims_in_conclusion: ["Ein jährliches Screening ab dem 40. Lebensjahr ist angezeigt."], promise_not_kept: ["Die Einleitung kündigt eine Antwort auf die Validitätsfrage an; das Fazit gibt sie nicht."],
          instructions_de: [{ section: co, instruction: "Beantworte im ersten Satz die Frage der Einleitung ausdrücklich mit den Begriffen Ausschluss und Validität." }, { section: co, instruction: "Streiche die neue Empfehlung zum jährlichen Screening." }], scores: [2, 2, 2, 2, 2, 0, 1, 0, 1, 1] });
        return JSON.stringify({ aim_statement_present: true, question: "Begrenzt der Ausschluss die Validität der Vorhersagemodelle?", answer_in_conclusion: "Der Ausschluss begrenzt die Validität der Vorhersagemodelle.", match: "yes", new_claims_in_conclusion: [], promise_not_kept: [], instructions_de: [], scores: [2, 2, 2, 2, 2, 2, 2, 2, 1, 2] });
      }
      case "quality": return JSON.stringify({ scores: Array.from({ length: 10 }, (x, i) => ({ n: i + 1, score: (i + 1) % 3 === 0 ? 1 : 2, note_de: "geprüft" })), summary_de: "Rahmung überwiegend gelungen." });
    }
    return "{}";
  };
}
function sse(text, stop, usage) {
  const ev = (o) => "event: " + o.type + "\ndata: " + JSON.stringify(o) + "\n\n";
  let out = ev({ type: "message_start", message: { usage: Object.assign({ input_tokens: 1000, output_tokens: 1 }, usage || {}) } });
  for (let i = 0; i < text.length; i += 400) out += ev({ type: "content_block_delta", delta: { type: "text_delta", text: text.slice(i, i + 400) } });
  out += ev({ type: "message_delta", delta: { stop_reason: stop || "end_turn" }, usage: { output_tokens: Math.ceil(text.length / 4) } });
  return out + ev({ type: "message_stop" });
}
function sseOpenAI(text) {
  const ev = (o) => "event: " + o.type + "\ndata: " + JSON.stringify(o) + "\n\n";
  return ev({ type: "response.output_text.delta", delta: text }) + ev({ type: "response.completed", response: { usage: { input_tokens: 500, output_tokens: Math.ceil(text.length / 4) } } });
}
/* literature services */
function openalexWork(i, extra) { return Object.assign({ id: "https://openalex.org/W" + (5000 + i), doi: "https://doi.org/10.0000/rs-cite." + i, title: "Testdatensatz Zitation " + i + ": associated work on dementia assessment", display_name: "", publication_year: 2015, type: "article", language: "en", primary_location: { source: { display_name: "Journal of Test Data" } }, authorships: [{ author: { display_name: "Cara Zitat" } }], biblio: { volume: "3", issue: "1", first_page: "1", last_page: "9" }, ids: {}, abstract_inverted_index: { Testdaten: [0], ohne: [1], Aussage: [2] }, cited_by_count: 100 - i }, extra || {}); }
function literatureRoute(state) {
  return async (route, url) => {
    const u = new URL(url); state.lit.push(u.host + u.pathname);
    if (u.host === "api.openalex.org") {
      const f = u.searchParams.get("filter") || "";
      if (/^\/works\/(doi|pmid):/.test(u.pathname)) { const n = Number((u.pathname.match(/rs-test\.(\d+)/) || [])[1] || 1); return route.fulfill({ contentType: "application/json", body: JSON.stringify({ id: "https://openalex.org/W1" + n, referenced_works: ["https://openalex.org/W5001", "https://openalex.org/W5002", "https://openalex.org/W50" + (10 + n)] }) }); }
      if (f.startsWith("cites:")) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ meta: { count: 1 }, results: [{ id: "https://openalex.org/W5003" }] }) });
      if (f.startsWith("openalex:")) { const ids = f.slice(9).split("|"); return route.fulfill({ contentType: "application/json", body: JSON.stringify({ meta: { count: ids.length }, results: ids.map((id) => openalexWork(Number(id.slice(1)) - 5000)) }) }); }
      const dup = (i) => openalexWork(900 + i, { doi: "https://doi.org/" + FIX[i].doi, title: FIX[i].title, ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/" + FIX[i].pmid } });
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ meta: { count: 3, next_cursor: null }, results: [dup(0), dup(1), openalexWork(950, { title: "Testdatensatz OpenAlex: unrelated nursing workforce survey" })] }) });
    }
    if (u.host === "api.semanticscholar.org") {
      if (state.s2Fail) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ message: "Forbidden (test)" }) });
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ total: 2, token: null, data: [{ paperId: "p1", title: FIX[2].title, abstract: FIX[2].abstract, year: 2014, authors: [{ name: "Anna Muster3" }], venue: "J Test", journal: { name: "Journal of Test Data", volume: "12", pages: "1-9" }, externalIds: { DOI: FIX[2].doi }, publicationTypes: ["JournalArticle"] }, { paperId: "p2", title: "Testdatensatz Semantic Scholar: unrelated cardiology trial", abstract: "Unrelated.", year: 2020, authors: [{ name: "Sam Sem" }], venue: "J Test", journal: { name: "Journal of Test Data" }, externalIds: {}, publicationTypes: ["JournalArticle"] }] }) });
    }
    if (u.host === "api.unpaywall.org") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ best_oa_location: { url_for_pdf: "https://oa.example.org/paper.pdf", url: "https://oa.example.org/paper", url_for_landing_page: "https://oa.example.org/paper", license: "cc-by", version: "publishedVersion", host_type: "repository" } }) });
    if (u.host === "api.crossref.org") return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
    return route.abort();
  };
}
module.exports = { makeResponder, sse, sseOpenAI, literatureRoute, wc, kindOf, condense };
