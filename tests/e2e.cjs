/* Research Studio v2.5 test suite. Runs the real application in Chromium. Language models and literature services are
   replaced by the MOCK layer in mocks.cjs, and PubMed by test fixtures injected into the page. All results are mock
   results: they verify the application's logic, safeguards and data flow, never the scientific quality of real model output.
   Run: cd tests && npm install && node e2e.cjs   (results in tests/out/) */
const { chromium } = require("playwright");
const fs = require("fs"); const path = require("path"); const JSZip = require("jszip");
const { Q, records: FIX } = require("./fixtures.cjs");
const { makeResponder, sse, sseOpenAI, literatureRoute, wc, kindOf } = require("./mocks.cjs");
const APP = "file://" + encodeURI(path.resolve(__dirname, "..", "Research Studio.html"));
const OUT = path.join(__dirname, "out"); fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const results = []; const metrics = {}; let scWriteG = "";
const ok = (group, name, cond, detail) => { results.push({ group, name, ok: !!cond, detail: detail == null ? "" : String(detail) }); console.log((cond ? "PASS " : "FAIL ") + "[" + group + "] " + name + (detail ? "  [" + String(detail).slice(0, 300) + "]" : "")); };
const state = { calls: [], requests: [], lit: [], cacheSeen: new Set(), question: Q };
const respond = makeResponder(state);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage(); const log = [];
  page.on("pageerror", (e) => log.push("PAGEERROR " + e.message + " " + String(e.stack || "").split("\n").slice(0, 3).join(" | ")));
  page.on("console", (m) => { if (m.type() === "error") log.push("CONSOLE " + m.text()); });
  const lit = literatureRoute(state);
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith("file:")) return route.continue();
    if (/jszip\.min\.js/.test(url)) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(__dirname, "node_modules/jszip/dist/jszip.min.js")) });
    if (/pdf\.worker\.min\.js/.test(url)) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(__dirname, "node_modules/pdfjs-dist/build/pdf.worker.min.js")) });
    if (/pdf\.min\.js/.test(url)) return route.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(__dirname, "node_modules/pdfjs-dist/build/pdf.min.js")) });
    if (/fonts\.(googleapis|gstatic)\.com/.test(url)) return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    if (/api\.anthropic\.com\/v1\/messages/.test(url)) {
      const body = JSON.parse(route.request().postData()); const content = body.messages[0].content;
      const prompt = typeof content === "string" ? content : content.map((b) => b.text).join("\n\n");
      const cacheBlock = Array.isArray(content) ? content.find((b) => b.cache_control) : null;
      const reqKind = kindOf(prompt); const reqRole = (prompt.match(/You are Reviewer ([ABCX]) \(/) || [])[1] || (/REVIEW SCOPE: SECTION GROUP/.test(prompt) ? "G" : "");
      const rec = { provider: "anthropic", model: body.model, max_tokens: body.max_tokens, effort: body.output_config && body.output_config.effort, thinking: body.thinking || null, cached: !!cacheBlock, len: prompt.length, kind: reqKind, role: reqRole, t0: Date.now() };
      /* v2.6: a group call (all reviewers, consecutive sections) counts as section call; role "G" */
      if (cacheBlock) rec.prefixHash = cacheBlock.text.length + ":" + require("crypto").createHash("md5").update(cacheBlock.text).digest("hex");
      if (reqKind === "reviewer") { rec.scope = /REVIEW SCOPE: (ONE SECTION|SECTION GROUP)/.test(prompt) ? "section" : /REVIEW SCOPE: MANUSCRIPT MAP/.test(prompt) ? "global" : "whole"; rec.sec = (prompt.match(/^SECTION UNDER REVIEW: (.+?) \[role:/m) || [])[1] || rec.scope; }
      state.requests.push(rec);
      const evS = (o) => "event: " + o.type + "\ndata: " + JSON.stringify(o) + "\n\n";
      const brokenStream = () => evS({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } }) + evS({ type: "error", error: { type: "api_error", message: "test: connection lost" } });
      /* v2.5 scenarios: persistent break of one section call, one rate limit, page hidden during a call, reload mid-review */
      if (reqKind === "reviewer" && state.holdReviewer) { await new Promise((r) => setTimeout(r, 6000)); return route.abort().catch(() => {}); }
      if (reqKind === "reviewer" && state.reloadAfterReviewer) { state.revSeen = (state.revSeen || 0) + 1; if (state.revSeen === state.reloadAfterReviewer) { state.reloadAfterReviewer = 0; state.holdReviewer = true; setTimeout(() => page.reload().then(() => { state.holdReviewer = false; }).catch(() => {}), 700); await new Promise((r) => setTimeout(r, 6000)); return route.abort().catch(() => {}); } }
      if (rec.scope === "section" && state.breakSection) { state.secSeen = (state.secSeen || 0) + 1; if (state.secSeen === state.breakSection) state.breakKey = reqRole + "|" + rec.sec; }
      if (rec.scope === "section" && state.breakKey === reqRole + "|" + rec.sec) { rec.broken = true; state.calls.push({ kind: "reviewer", role: reqRole, broken: true, prompt }); return route.fulfill({ status: 200, contentType: "text/event-stream", body: brokenStream() }).catch(() => {}); }
      if (rec.scope === "section" && state.rate429At) { state.secSeen429 = (state.secSeen429 || 0) + 1; if (state.secSeen429 === state.rate429At) { state.rate429At = 0; rec.status = 429; rec.t1 = Date.now(); state.t429 = rec.t1; state.req429 = rec; return route.fulfill({ status: 429, headers: { "retry-after": "0" }, contentType: "application/json", body: JSON.stringify({ error: { type: "rate_limit_error", message: "test: rate limited" } }) }).catch(() => {}); } }
      if (rec.scope === "section" && state.hideAt) { state.secSeenHide = (state.secSeenHide || 0) + 1; if (state.secSeenHide === state.hideAt) { state.hideAt = 0; rec.hiddenBreak = true; await page.evaluate(() => { window.__vis = "hidden"; document.dispatchEvent(new Event("visibilitychange")); }); return route.fulfill({ status: 200, contentType: "text/event-stream", body: brokenStream() }).catch(() => {}); } }
      if (state.delayMs) { await new Promise((r) => setTimeout(r, state.delayMs)); }
      if (reqKind === "reviewer" && state.reviewerDelayMs) { await new Promise((r) => setTimeout(r, state.reviewerDelayMs)); }
      rec.t1 = Date.now();
      if (reqKind === "reviewer" && state.failReviewerRole === reqRole) { state.calls.push({ kind: "reviewer", role: reqRole, failed: true, prompt }); return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { type: "invalid_request_error", message: "test: reviewer request rejected" } }) }).catch(() => {}); }
      if (reqKind === "reviewer" && state.streamErrorReviewerRole === reqRole) {
        const full = respond(prompt); const cut = full.slice(0, full.indexOf("}", full.indexOf('"issues"')) + 1);
        const ev = (o) => "event: " + o.type + "\ndata: " + JSON.stringify(o) + "\n\n";
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: ev({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } }) + ev({ type: "content_block_delta", delta: { type: "text_delta", text: cut } }) + ev({ type: "error", error: { type: "api_error", message: "test: connection lost" } }) }).catch(() => {});
      }
      if (state.rejectEffortFor && body.model === state.rejectEffortFor && body.output_config) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { type: "invalid_request_error", message: "output_config.effort: Extra inputs are not permitted" } }) }).catch(() => {});
      const txt = respond(prompt); const last = state.calls[state.calls.length - 1];
      if (last.kind === "reviewer" && state.cutFirstReviewer) { state.cutFirstReviewer = false; last.cut = true; return route.fulfill({ status: 200, contentType: "text/event-stream", body: sse("", "max_tokens") }).catch(() => {}); }
      let usage = { input_tokens: Math.ceil(prompt.length / 4) };
      if (cacheBlock) { const k = cacheBlock.text.length + ":" + cacheBlock.text.slice(0, 200); const n = Math.ceil(cacheBlock.text.length / 4); usage = { input_tokens: Math.ceil((prompt.length - cacheBlock.text.length) / 4), [state.cacheSeen.has(k) ? "cache_read_input_tokens" : "cache_creation_input_tokens"]: n }; state.cacheSeen.add(k); }
      if (last.kind === "claims" && state.abortClaimsAfter) { state.claimsSeen = (state.claimsSeen || 0) + 1; if (state.claimsSeen > state.abortClaimsAfter) { state.abortClaimsAfter = 0; await page.evaluate(() => { if (S.busy) S.busy.ctl.abort(); }); return route.abort().catch(() => {}); } }
      if (last.kind === "write" && state.holdWrites) { await new Promise((r) => setTimeout(r, 6000)); return route.abort().catch(() => {}); }
      if (last.kind === "write" && state.reloadAfterWrites != null) { state.writesSeen = (state.writesSeen || 0) + 1; if (state.writesSeen === state.reloadAfterWrites) { state.reloadAfterWrites = null; state.holdWrites = true; setTimeout(() => page.reload().then(() => { state.holdWrites = false; }).catch(() => {}), 700); } }
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: sse(txt, "end_turn", usage) }).catch(() => {});
    }
    if (/api\.openai\.com\/v1\/responses/.test(url)) {
      const body = JSON.parse(route.request().postData()); state.requests.push({ provider: "openai", model: body.model, max_tokens: body.max_output_tokens, len: String(body.input).length });
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: sseOpenAI(respond(String(body.input))) });
    }
    return lit(route, url);
  });
  const installMocks = () => page.evaluate((fix) => {
      /* PubMed is replaced by fixtures at the function level (the HTTP parsing of PubMed is unchanged from earlier versions and covered by the live self-test in the app) */
      window.__FIX = fix.map((r) => { const o = Object.assign({}, r); delete o._design; delete o._level; return o; });
      window.pubmedCount = async () => ({ count: __FIX.length, via: "PubMed (NCBI)", notFound: [] });
      window.pubmedRetrieve = async () => ({ count: __FIX.length, ids: __FIX.map((r) => r.pmid) });
      window.pubmedMeta = async (ids) => __FIX.filter((r) => ids.includes(r.pmid)).map((r) => JSON.parse(JSON.stringify(r)));
      S.settings.apiKey = "sk-ant-test-0123456789012345678901234567890123456789"; S.settings.contactEmail = "tests@example.org"; S.settings.budget = 15;
      /* v2.6: one section per group call, so that the tests of the section-wise review of 2.5 (break, rate limit, hidden page, reload) keep several section calls */
      S.settings.reviewGroupWords = 1; saveSettingsSoon(0);
      /* waits of the retry logic shortened for the tests (app: 5, 15, 30 s); automatic continuation only when a test triggers it */
      BACKOFF.net = [50, 50, 50]; BACKOFF.rate = 50; AUTO.delayMs = 600000;
      if (!window.__visPatched) { window.__visPatched = true; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__vis || "visible" }); }
    }, FIX);
  const boot = async () => { await page.goto(APP); await page.waitForFunction(() => typeof S !== "undefined" && C.ready && !S.loadingProjects); await installMocks(); };
  await boot();
  const idle = () => page.waitForFunction(() => !S.busy, null, { timeout: 120000 });
  const shot = (n, full) => page.screenshot({ path: path.join(OUT, "shots", n + ".png"), fullPage: !!full });
  const clearToasts = () => page.evaluate(() => document.querySelector("#toasts").replaceChildren());
  const drive = async (stopAt) => {
    for (let i = 0; i < 40; i++) {
      const a = await page.evaluate(() => { const a = nextAction(); return a ? { kind: a.kind, stage: a.stage, title: a.title } : null; });
      if (!a || a.kind === "done" || a.kind === "manual" || a.kind === "blocked") return a;
      if (a.kind === "approve") { if (a.stage === stopAt) return a; await page.evaluate((s) => approveAndContinue(s), a.stage); }
      else await page.evaluate(() => autopilot());
      await idle();
    }
    return null;
  };
  const newProject = (o) => page.evaluate(async (o) => { S.view = "home"; S.project = null; S.np = Object.assign(defaultNp(), o); await createProject(); return S.project.id; }, o);

  /* ===================== 0. Baseline and regression ===================== */
  const st = await page.evaluate(() => selfTestOffline());
  ok("Regression", "Offline-Selbsttest der App (" + st.length + " Prüfungen)", st.every((x) => x.ok), st.filter((x) => !x.ok).map((x) => x.name).join(", "));
  /* v2.6: settings of a fresh installation (checked in part 4) */
  metrics.bootPreset = await page.evaluate(() => ({ preset: S.settings.modelPreset, extract: routeModel("extract").model, appraiseEffort: taskCfg("appraise").effort, writeOpening: writeEffort({ id: "x", role: "opening" }), writeBody: writeEffort({ id: "y", role: "body" }), synthesis: routeModel("synthesis").model }));
  const legacy = await page.evaluate(async () => {
    const id = "p_legacy22";
    const p = { id, title: "Projekt aus Version 2.2", type: "scoping", question: "Alte Frage?", lang: "de", journal: "", guidelines: "", words: 6000, pages: 4, absWords: 250, createdAt: "2026-11-01T10:00:00.000Z", updatedAt: "2026-11-02T10:00:00.000Z",
      stages: { konzept: "approved", suche: "approved", screening: "approved", extraktion: "approved", synthese: "approved", manuskript: "approved" }, nextKey: 2, dupesRemoved: 0, searchRuns: [{ at: "2026-11-01T10:00:00.000Z", source: "PubMed", query: "x", total: 1, retrieved: 1, added: 1 }], outline: [{ id: "s_old1", heading: "Einleitung", level: 1, purpose_de: "", target_words: 600, keys: ["R1"] }],
      ms: { title: "", abstract: "Alt.", keywords: "" }, konzept: { refined_question: "Alte Frage?", framework: "PCC", elements: [], objectives: [], inclusion: ["x"], exclusion: [], notes_de: "" }, synthesis: { themes: [{ title: "T", summary: "S [@R1].", keys: ["R1"] }], contradictions: [], gaps: [], research_gap_statement: "", journals: [], notes_de: "" }, keyFindings: [],
      modelArticles: { items: [], structure: null, summary: "" }, strategy: { blocks: [{ name: "A", terms: ['"x"[tiab]'] }], date_from: "", date_to: "", rationale_de: "", useOpenalex: true, openalexMax: 200, humans: true, langs: ["english"], maxRecords: 100, autoCalibrate: true, calibration: [] }, checkpoints: "key", budget: 15, usage: { input: 0, output: 0, cost: 0.4, calls: 3 }, methodSpec: null, visuals: [], autoRevise: false, describeWorkflow: false };
    await Store.save(P.project(id), p);
    await Store.save(P.record(id, "R1"), { key: "R1", title: "Alte Studie.", year: "2020", journal: "Der Nervenarzt", authors: [{ last: "Böhm", fore: "Julia", initials: "" }], abstract: "Ein alter Befund steht hier.", verified: "pubmed", sources: ["PubMed"], origin: "PubMed", screen: { decision: "include" }, extraction: { design: "x", evidence_level: "cross", rigour: 3, main_findings: "Ein alter Befund" }, evidence: [{ claim: "c", quote: "Ein alter Befund steht hier", vstatus: "exact", passage: "A", location: "Abstract" }], prepAt: "2026-11-01T10:00:00.000Z" });
    await Store.save(P.section(id, "s_old1"), { text: "Ein alter Absatz mit Beleg [@R1].", updatedAt: "2026-11-02T10:00:00.000Z", note: "KI-Entwurf", history: [{ at: "2026-11-01T10:00:00.000Z", text: "Ältere Fassung [@R1].", note: "vor Überarbeitung" }] });
    await Store.save(P.part(id, "review"), { gutachten: { verdict_de: "Alt.", recommendation: "minor revision", at: "2026-11-02T10:00:00.000Z", issues: [{ id: "g0", severity: "major", section: "Einleitung", issue_de: "Alt", suggestion_de: "", quote: "", selected: true, done: true }] }, claims: [{ id: "c1", sid: "s_old1", sentence: "Ein alter Absatz mit Beleg [@R1].", keys: ["R1"], verdict: "supported", key: "R1", passage: "", selected: false, done: false }] });
    await loadProjects(); await openProject(id); const P2 = S.project; const out = { err: [] };
    for (const s of stagesFor("scoping")) { try { S.stage = s; render(); } catch (e) { out.err.push(s + ": " + e.message); } }
    out.stages = Object.assign({}, P2.stages); out.ledger = (P2.ledger && P2.ledger.findings || []).length; out.mode = P2.mode; out.schema = P2.schemaVersion; out.text = S.sections.s_old1.text; out.legacyReview = !!S.review.gutachten; out.firstOpen = firstOpenStage();
    try { const b = await buildDocx({}); out.docx = b.size; } catch (e) { out.err.push("docx " + e.message); }
    return out;
  });
  ok("Regression", "Projekt aus Version 2.2 öffnet: Freigaben, Texte, altes Gutachten erhalten; Evidenzregister aus vorhandener Extraktion aufgebaut", !legacy.err.length && legacy.stages.manuskript === "approved" && legacy.stages.evidenz === "approved" && legacy.ledger === 2 && legacy.mode === "academic" && legacy.schema === 3 && legacy.legacyReview && legacy.docx > 3000 && legacy.firstOpen === "pruefung", JSON.stringify(legacy));
  await page.evaluate(() => { S.stage = "pruefung"; render(); }); await shot("00-legacy-pruefung", true);

  /* ===================== A. Workflow orchestration, routing, budget ===================== */
  const pidA = await newProject({ type: "narrative", question: "Testfrage A", words: 1500 });
  await page.evaluate(() => { S.records = __FIX.slice(0, 3).map((r, i) => Object.assign(JSON.parse(JSON.stringify(r)), { key: "R" + (i + 1) })); S.project.nextKey = 4; });
  const r0 = state.requests.length;
  const a1 = await page.evaluate(async () => { const r = await ai(promptScreen(S.project, S.records), { task: "screen", json: true }); return Array.isArray(r) ? r.length : -1; });
  const reqScreen = state.requests[r0];
  ok("A Orchestrierung", "Aufgabenbezogenes Budget: Screening fordert 4000 sichtbare + 2500 Denk-Tokens an (v2.2: pauschal mindestens 32000) und sendet effort=low", reqScreen && reqScreen.max_tokens === 6500 && reqScreen.effort === "low" && a1 === 3, JSON.stringify(reqScreen));
  const a2 = await page.evaluate(async () => { const r = await ai(promptScreen(S.project, S.records), { task: "screen", json: true }); return r.length; });
  ok("A Orchestrierung", "Cache: identische Screening-Anfrage wird ohne API-Aufruf aus dem Projekt-Cache beantwortet", state.requests.length === r0 + 1 && a2 === 3, "Anfragen: " + (state.requests.length - r0));
  state.truncateNextScreen = true;
  const a3 = await page.evaluate(async () => { const r = await ai(promptScreen(S.project, S.records.slice(0, 2)), { task: "screen", json: true, noCache: true }); return r; });
  ok("A Orchestrierung", "Abgeschnittenes JSON wird gerettet: vollständige Elemente bleiben, ohne die ganze Antwort neu anzufordern", Array.isArray(a3) && a3.length === 1 && a3[0].key === "R1", JSON.stringify(a3));
  const fb = await page.evaluate(async () => { const k = S.settings.apiKey; S.settings.apiKey = ""; S.settings.openaiKey = "sk-test-openai-0123456789012345678901234567890"; try { const r = await ai(promptScreen(S.project, S.records), { task: "screen", json: true, noCache: true }); return { ok: Array.isArray(r), missing: missingKeys().length }; } finally { S.settings.apiKey = k; S.settings.openaiKey = ""; } });
  const lastReq = state.requests[state.requests.length - 1];
  ok("A Orchestrierung", "Modellrouter: Ohne Claude-Schlüssel läuft die Aufgabe auf dem gleichwertigen Modell des anderen Anbieters, ohne Blockade", fb.ok && fb.missing === 0 && lastReq.provider === "openai" && lastReq.model === "gpt-6.1-terra", JSON.stringify(lastReq));
  state.rejectEffortFor = "claude-legacy-x";
  const ef = await page.evaluate(async () => { S.settings.customModels = [{ id: "claude-legacy-x", name: "Legacy X", provider: "anthropic", inp: 1, out: 5, effort: true }]; S.settings.taskCfg = { ask: { model: "claude-legacy-x" } }; try { const r = await ai("Answer the QUESTION using only the PASSAGES", { task: "ask" }); return { text: r.text, noEffort: S.noEffort && S.noEffort.has("claude-legacy-x") }; } finally { S.settings.taskCfg = {}; S.settings.customModels = []; } });
  const efReqs = state.requests.filter((r) => r.model === "claude-legacy-x");
  ok("A Orchestrierung", "Modell ohne Aufwandsstufe: 400-Antwort führt zu genau einer Wiederholung ohne effort, danach merkt sich die App das", ef.noEffort && efReqs.length === 2 && efReqs[0].effort && !efReqs[1].effort, JSON.stringify(efReqs));
  state.rejectEffortFor = null;
  const bud = await page.evaluate(async () => { S.project.budget = 0.0001; S.project.usage.cost = 0; const before = performance.now(); await new Promise((res) => { run("Budgettest", async () => { await ai(promptScreen(S.project, S.records), { task: "screen", json: true, noCache: true }); }, { kind: "screen" }).then(res); }); const t = S.tasks.items[0]; S.project.budget = 15; return { status: t.status, err: (t.errors[0] || {}).msg || "" }; });
  ok("A Budget", "Budget: Ein Aufruf, dessen ungünstigster Fall das Restbudget übersteigt, wird vor dem Senden gestoppt; Aufgabe pausiert", bud.status === "paused" && /kann bis zu/.test(bud.err), JSON.stringify(bud));
  const tq = state.requests.length; state.delayMs = 2500;
  const to = await page.evaluate(async () => { S.settings.idleTimeoutSec = 1; try { await ai("Answer the QUESTION using only the PASSAGES", { task: "ask" }); return "no error"; } catch (e) { return e.code; } finally { delete S.settings.idleTimeoutSec; } });
  state.delayMs = 0;
  ok("A Fehlerbehandlung", "Zeitlimit: Anfrage ohne Antwort wird nach dem Limit abgebrochen, bis zu dreimal wiederholt (Wartezeiten 5, 15, 30 s; im Test verkürzt), dann klar gemeldet", to === "timeout" && state.requests.length - tq === 4, to + " · Versuche " + (state.requests.length - tq));
  const est = await page.evaluate(() => { const e = estimateJob("claims", 10, 14000); return e && e.cost; });
  ok("A Budget", "Kostenschätzung vor der Ausführung liefert einen Betrag aus Tokenschätzung und hinterlegtem Preis", est > 0 && est < 5, est);
  await page.evaluate(async (id) => { await deleteProject(id); }, pidA);

  /* ===================== Benchmark: Perspective Article (mock run) ===================== */
  state.calls.length = 0; state.requests.length = 0; state.overshootSection = "Evidence: what excluded populations do to prediction models"; state.markersIn = "Why underrepresentation matters now"; state.verifyPartialOnce = true;
  const pidB = await newProject({ type: "perspective", question: Q, words: 1200, lang: "en", title: "Benchmark Perspective", mode: "academic" });
  await page.evaluate(() => { S.project.autoRevise = true; saveProjectSoon(0); });
  let a = await drive("synthese");
  const bm = await page.evaluate(() => { const p = S.project; return { runs: p.searchRuns.map((r) => ({ s: r.source, total: r.total, retrieved: r.retrieved, added: r.added, dupes: r.dupes, err: r.error, sup: !!r.supplementary })), lib: S.records.length, inc: included().length, ledger: (p.ledger.findings || []).length, verified: p.ledger.findings.filter((f) => f.verified).length, notFound: p.ledger.findings.filter((f) => f.kind === "quote" && !f.verified).length, ledgerAI: !!p.ledger.ai, conflicts: p.ledger.findings.filter((f) => (f.conflicts || []).length).length, appraised: included().filter((r) => r.appraisal).length, tools: [...new Set(included().filter((r) => r.appraisal).map((r) => r.appraisal.tool))], novelty: p.novelty && p.novelty.differentiation, stages: stagesFor(p.type) }; });
  ok("Benchmark", "Ablauf bis zum Kontrollpunkt Argumentation (Autopilot): 9 Etappen inkl. Evidenzregister", a && a.kind === "approve" && a.stage === "synthese" && bm.stages.length === 9 && bm.stages[4] === "evidenz", JSON.stringify(a));
  ok("B Discovery", "Mehrere Datenbanken: PubMed, OpenAlex und Semantic Scholar je mit Anfrage, Treffern, geladenen Datensätzen, Neuzugängen und Duplikaten protokolliert", ["PubMed", "OpenAlex", "Semantic Scholar"].every((s) => bm.runs.some((r) => r.s === s && r.total != null && r.dupes != null)) && bm.runs.find((r) => r.s === "OpenAlex").dupes === 2 && bm.runs.find((r) => r.s === "Semantic Scholar").dupes === 1, JSON.stringify(bm.runs));
  const prov = await page.evaluate(() => { const r = S.records.find((x) => x.doi === __FIX[0].doi); return { sources: r.sources, prov: (r.provenance || []).length }; });
  ok("B Discovery", "Provenienz je Datensatz: Ein in PubMed und OpenAlex gefundener Datensatz kennt beide Suchläufe", prov.prov === 2 && prov.sources.includes("OpenAlex"), JSON.stringify(prov));
  ok("A Tempo", "Modus Wissenschaftlich: keine KI-Strukturierung des Evidenzregisters und kein GRADE (beides nur im Modus Einreichung); spart Zeit", !bm.ledgerAI && !state.calls.some((c) => c.kind === "ledger" || c.kind === "grade"), JSON.stringify({ ledgerAI: bm.ledgerAI }));
  ok("C Evidenzregister", "Register aus Extraktion: wörtlich belegte Stellen, nicht gefundene Stelle und Paraphrasen getrennt", bm.ledger > 20 && bm.notFound === 1 && bm.verified >= 20, JSON.stringify({ ledger: bm.ledger, verified: bm.verified, notFound: bm.notFound, conflicts: bm.conflicts }));
  ok("E Bewertung", "Designspezifische Instrumente gewählt (JBI Querschnitt, JBI Kohorte, PROBAST, CASP, AMSTAR 2)", ["jbi_cross", "jbi_cohort", "probast", "casp_qual", "amstar2"].every((t) => bm.tools.includes(t)) && bm.appraised === bm.inc, JSON.stringify(bm.tools));
  const apx = await page.evaluate(() => { const r = included().find((x) => x.appraisal && x.appraisal.tool === "probast"); const d = r.appraisal; return { overall: d.overall, d2: d.domains[1].judgment, approved: d.approved, quoteStatus: d.domains[0].vstatus }; });
  ok("E Bewertung", "Ungültiges Urteil wird zu „unklar“ statt erfunden; PROBAST-Gesamturteil folgt der Regel (eine Domäne hoch → hoch); Vorschlag nicht bestätigt", apx.d2 === "unclear" && apx.overall === "high" && apx.approved === false && apx.quoteStatus === "exact", JSON.stringify(apx));
  ok("D Neuheit", "Neuheitsprüfung vor der Synthese mit Abgrenzung und Beitrag", bm.novelty === "sufficient");
  const nvPrompt = state.calls.find((c) => c.kind === "novelty").prompt;
  ok("D Neuheit", "Artikeltyp-Logik im Prompt: Perspective verlangt These, Einwand und Implikationen; geringe Trefferzahl gilt nicht als Lücke", /original, defensible thesis/.test(nvPrompt) && /not established merely because few records/.test(nvPrompt));
  const syn = await page.evaluate(() => { const p = S.project; return { arg: !!(p.synthesis.argument && p.synthesis.argument.thesis), fns: p.outline.map((s) => s.fn), glossary: p.glossary.length, grade: (p.synthesis.grade || []).length }; });
  ok("D Argumentation", "Argumentationsplan mit These, Gegenargumenten und Beitrag; jede Gliederungsposition mit eigener Funktion; Begriffsliste", syn.arg && syn.fns.every(Boolean) && new Set(syn.fns).size === syn.fns.length && syn.glossary >= 1, JSON.stringify(syn));
  await page.evaluate(() => goStage("synthese")); await clearToasts(); await shot("10-argumentation", true);
  await page.evaluate(() => goStage("evidenz")); await clearToasts(); await shot("11-evidenzregister", true);
  /* interrupt the writing after two sections, reload the page, resume */
  state.reloadAfterWrites = 2; state.writesSeen = 0;
  await page.evaluate(() => approveAndContinue("synthese"));
  await page.waitForTimeout(2500); await page.waitForFunction(() => typeof S !== "undefined" && C.ready && !S.loadingProjects, null, { timeout: 30000 });
  await installMocks();
  await page.waitForFunction(() => typeof S !== "undefined" && C.ready && !S.loadingProjects, null, { timeout: 30000 }); state.holdWrites = false;
  const re = await page.evaluate(async (id) => { await openProject(id); const t = S.tasks.items.find((x) => x.label === "Autopilot"); return { status: t && t.status, note: t && t.note, written: S.project.outline.filter((s) => S.sections[s.id] && S.sections[s.id].text).length, total: S.project.outline.length, resumable: openTasks().length }; }, pidB);
  ok("A Wiederaufnahme", "Unterbrechung (Seite neu geladen): Aufgabe erscheint als pausiert, bereits geschriebene Abschnitte sind gespeichert", re.status === "paused" && re.written === 2 && re.resumable >= 1, JSON.stringify(re));
  const writesBefore = state.calls.filter((c) => c.kind === "write").length;
  await page.evaluate(() => { const t = openTasks()[0]; if (t) resumeTask(t); }); await idle();
  a = await drive("manuskript");
  const writesAfter = state.calls.filter((c) => c.kind === "write").length;
  const ms = await page.evaluate(() => S.project.outline.map((s) => ({ h: s.heading, w: words(S.sections[s.id].text), t: s.target_words, lim: secLimit(s), note: S.sections[s.id].note })));
  ok("A Wiederaufnahme", "Fortsetzen schreibt nur die fehlenden Abschnitte (keine Wiederholung erledigter Arbeit)", writesAfter - writesBefore === ms.length - 2 && a && a.stage === "manuskript", (writesAfter - writesBefore) + " von " + (ms.length - 2) + " erwarteten Schreibaufrufen");
  ok("F Manuskript", "Jeder Abschnitt innerhalb seiner Obergrenze; der überlange Entwurf wurde verdichtet, ohne Zitationen zu verlieren", ms.every((x) => x.w <= x.lim) && ms.some((x) => /verdichtet/.test(x.note)), JSON.stringify(ms.map((x) => [x.h.slice(0, 20), x.w, x.lim])));
  const wp = state.calls.filter((c) => c.kind === "write").pop().prompt;
  ok("F Manuskript", "Schreibprompt enthält Argumentationsplan, Funktion des Abschnitts, Begriffsliste, Evidenzpaket und Regeln zum epistemischen Status", /APPROVED ARGUMENT PLAN/.test(wp) && /ARGUMENTATIVE FUNCTION OF THIS SECTION/.test(wp) && /TERMINOLOGY/.test(wp) && /VERIFIED EVIDENCE FINDINGS FOR THIS SECTION/.test(wp) && /EPISTEMIC STATUS/.test(wp));
  const synP = state.calls.find((c) => c.kind === "synthesis").prompt;
  ok("F Überschriften", "Synthese verlangt inhaltsbezogene Überschriften, die die Argumentationslinie zeigen; Vorlagen-Etiketten sind ausdrücklich ausgeschlossen; die Formatvorlage gilt als Abfolge von Funktionen, nicht als Überschriften", /Never use generic template labels/.test(synP) && /sequence of headings alone shows the line of argument/.test(synP) && /never use these labels as headings/.test(synP));
  ok("F Arbeitsentwurf", "Schreibprompt untersagt Hinweise auf KI, Datenbankauswahl, nur als Abstract verfügbare Quellen und den Prüfstatus im Text, auch in den Limitationen", /WORKING DRAFT: Do not mention artificial intelligence, the number or choice of databases, that sources were available only as abstracts/.test(wp) && /Limitations concern the evidence and the argument/.test(wp));
  /* context size: v2.2 method vs v2.3 method on the same project */
  const ctxCmp = await page.evaluate(() => {
    const legacy = (sec) => { const p = S.project; const inc = included(); const pri = new Set(sec.keys || []); const prioritized = [...inc.filter((r) => pri.has(r.key)), ...inc.filter((r) => !pri.has(r.key))]; let sources = ""; for (const absChars of [1600, 900, 400, 0]) { sources = prioritized.map((r) => sourcesBlock([r], { abstractChars: pri.has(r.key) ? absChars + 600 : absChars })).join("\n\n"); if (byteLen(sources) < 140000) break; } const idx = (p.outline || []).findIndex((x) => x.id === sec.id); const written = (p.outline || []).map((x, i) => ({ x, i, t: (S.sections[x.id] && S.sections[x.id].text) || "" })).filter((o) => o.t && o.x.id !== sec.id).map((o) => "## " + o.x.heading + "\n" + trunc(o.t, o.i < idx ? 2600 : 1200)).join("\n\n").slice(0, 24000); return { sources, written, chapters: "", neighbours: neighbourContext(sec) }; };
    const p = S.project; const sec = p.outline[3]; const a = { legacy: promptWrite(p, sec, legacy(sec)).length, v23: promptWrite(p, sec, buildWriteContext(sec)).length };
    const keep = S.records; const big = []; for (let i = 0; i < 40; i++) { const r = JSON.parse(JSON.stringify(included()[i % included().length])); r.key = "X" + i; r.abstract = (r.abstract + " ").repeat(6); big.push(r); }
    S.records = [...keep.filter((r) => !(r.screen && r.screen.decision === "include")), ...big]; const b = { legacy: promptWrite(p, sec, legacy(sec)).length, v23: promptWrite(p, sec, buildWriteContext(sec)).length }; S.records = keep; return { a, b };
  });
  metrics.context = ctxCmp;
  ok("F Kontext", "Abschnittsbezogenes Evidenzpaket verkleinert den Schreibprompt bei 40 Studien deutlich (gemessen in Zeichen)", ctxCmp.b.v23 < ctxCmp.b.legacy * 0.6, JSON.stringify(ctxCmp));
  await page.evaluate(() => goStage("manuskript")); await clearToasts(); await page.evaluate(() => window.scrollTo(0, 0)); await shot("12-manuskript");
  /* review, revision, claims. These checks of version 2.4 run in the preserved option "Ganzes Manuskript in einem Aufruf";
     the section-wise review (default since 2.5) is tested separately below. */
  await page.evaluate(() => { S.settings.reviewScope = "whole"; });
  state.cutFirstReviewer = true;
  await page.evaluate(() => approveAndContinue("manuskript")); await idle();
  a = await drive("pruefung");
  const rv = await page.evaluate(() => { const r = S.review; const P0 = r.panel; return { mode: P0.mode, roles: Object.keys(P0.reviewers), plan: P0.editor.plan.map((x) => ({ id: x.id, sel: x.selected, done: x.done, rev: x.rev && x.rev.status, from: x.from })), conflicts: P0.editor.conflicts.length, dnc: P0.editor.do_not_change.length, revs: (r.revisions || []).map((x) => ({ h: x.heading, st: x.status, wb: x.wordsBefore, wa: x.wordsAfter, b: x.budget, t: Number((S.project.outline.find((s) => s.id === x.sid) || {}).target_words) || 0 })), claims: visibleClaims().map((c) => ({ v: c.verdict, s: c.sentence.slice(0, 60), cited: c.cited, basis: c.basis })), allClaims: (r.claims || []).length, autoRounds: r.autoRounds, cost: S.project.usage }; });
  ok("G Begutachtung", "Wissenschaftliches Gutachten: Rollen A und B unabhängig, danach Herausgeber; Revisionsplan mit Quellen-IDs", rv.mode === "scientific" && rv.roles.sort().join() === "A,B" && rv.plan.length === 3 && rv.plan[0].from.join() === "A1,B1", JSON.stringify(rv.plan));
  const revCalls = state.calls.filter((c) => c.kind === "reviewer"); const cutRole = revCalls[0].role; const revReqs = state.requests.filter((r) => r.kind === "reviewer" && r.role === cutRole);
  ok("A Orchestrierung", "Leere, abgeschnittene Gutachterantwort wird einmal mit verdoppeltem Spielraum wiederholt", revCalls[0].cut && revReqs.length >= 2 && revReqs[1].max_tokens === revReqs[0].max_tokens * 2, revReqs.map((r) => r.max_tokens).join(" → "));
  const rq = state.requests.filter((r) => r.kind === "reviewer")[0];
  const idleSec = await page.evaluate(() => S.settings.idleTimeoutSec || 900);
  ok("G Stabilität", "Gutachten: mittlere Denkstufe, 8000 sichtbare + 6000 Denk-Tokens, zusammengefasste Denkanzeige hält den Datenstrom aktiv; Zeitlimit ohne Datenfluss 900 s", rq.effort === "medium" && rq.max_tokens === 14000 && rq.thinking && rq.thinking.display === "summarized" && idleSec === 900, JSON.stringify({ effort: rq.effort, max: rq.max_tokens, thinking: rq.thinking, idleSec }));
  ok("G Begutachtung", "Herausgeber: Widerspruch zwischen Gutachtern bleibt sichtbar, ein Kommentar bewusst nicht übernommen; nur gravierend-eindeutige Punkte vorausgewählt", rv.conflicts === 1 && rv.dnc === 1 && rv.plan[0].sel && !rv.plan[1].sel && !rv.plan[2].sel);
  ok("G Revision", "Ausgewählter Punkt gezielt überarbeitet, unabhängig geprüft (seit 2.6: Teilbehebung ohne Inhaltsverlust angenommen) und erst dann erledigt; Abschnitt im Revisionsbudget (seit 2.6: höchstens 5 % über dem Wortziel, solange das Manuskript im Ziel bleibt)", rv.plan[0].done && rv.plan[0].rev === "verified" && rv.revs.length >= 1 && rv.revs.every((x) => x.st === "rejected" || (x.wa <= x.b && x.b <= Math.max(x.wb, Math.round(x.t * 1.05)))), JSON.stringify(rv.revs));
  const cv = (v) => rv.claims.filter((c) => c.v === v).length;
  if (process.env.DEBUG) console.log("DEBUG uncited:", JSON.stringify(await page.evaluate(() => ({ uncited: (S.review.claims || []).filter((c) => !c.cited).map((c) => [c.verdict, c.sentence.slice(0, 50)]), sec0: S.sections[S.project.outline[0].id].text.slice(0, 400), kinds: null }))), JSON.stringify(state.calls.reduce((m, c) => { m[c.kind] = (m[c.kind] || 0) + 1; return m; }, {})));
  ok("C Aussagen", "Alle substanziellen Aussagen erhalten einen Status, auch Sätze ohne Zitation", rv.claims.length >= 20 && rv.claims.every((c) => c.v) && cv("unsupported") >= 1 && cv("interpretation_unlabeled") >= 1, JSON.stringify({ n: rv.claims.length, all: rv.allClaims, sup: cv("supported"), uns: cv("unsupported"), unl: cv("interpretation_unlabeled"), con: cv("contradicted"), unv: cv("unverifiable") }));
  ok("C Aussagen", "Sicherung (seit 2.6): „gestützt“ ohne wörtliche Stelle bleibt bei reinem Abstract gestützt mit Grundlage „Abstract“, bei Volltext „vereinbar“; Widerspruch wird erkannt", rv.claims.some((c) => /always invalid/.test(c.s) && ((c.v === "supported" && c.basis === "Abstract") || (c.v === "consistent" && /^Volltext/.test(c.basis || "")))) && rv.claims.some((c) => /fully resolved/.test(c.s) && c.v === "contradicted"), JSON.stringify(rv.claims.filter((c) => /always invalid/.test(c.s))));
  ok("G Revision", "Automatische Revisionsrunden bleiben begrenzt; der Autopilot hält geordnet am Kontrollpunkt", a && a.kind === "approve" && a.stage === "pruefung" && rv.autoRounds <= 2, JSON.stringify(a) + " Runden " + rv.autoRounds);
  /* claims: outdated only rechecked */
  const before = state.calls.filter((c) => c.kind === "claims").length;
  const chg = await page.evaluate(async () => { const sec = S.project.outline.find((x) => { const t = S.sections[x.id] && S.sections[x.id].text; return t && /\[@/.test(splitSentences(parasOf(t)[0])[0] || ""); }); const s = S.sections[sec.id]; const first = splitSentences(parasOf(s.text)[0])[0]; setSectionText(sec.id, s.text.replace(first, first.replace(/^(\S+)/, "Indeed, $1")), "Test"); await new Promise((r) => run("Quellenprüfung", claimsCore, { kind: "claims" }).then(r)); return { outdated: (S.review.claimsOutdated || []).length }; });
  const after = state.calls.filter((c) => c.kind === "claims").length;
  ok("C Aussagen", "Geänderte Aussage: alte Prüfung als veraltet archiviert, nur die geänderte Aussage neu geprüft (ein Paket)", chg.outdated >= 1 && after - before === 1, JSON.stringify(chg) + " Pakete " + (after - before));
  await page.evaluate(() => goStage("pruefung")); await clearToasts(); await shot("13-begutachtung", true);
  /* response doc, submission mode */
  const resp = await page.evaluate(() => buildResponseDoc()); fs.writeFileSync(path.join(OUT, "response-to-reviewers.md"), resp);
  ok("G Begutachtung", "Antwort an die Gutachter aus Kommentaren, Plan und geprüften Revisionen, mit Platzhaltern für offene Punkte", /Kommentar A1/.test(resp) && /Umgesetzt \(Revisionspunkt E1, unabhängig geprüft/.test(resp) && /Noch offen \(Revisionspunkt E2\)/.test(resp) && /\[Antwort der Autorin ergänzen\]/.test(resp));
  await page.evaluate(() => { S.project.mode = "submission"; S.reviewMode = "submission"; S.review.panel = null; }); await page.evaluate(() => doReviewPanel("submission")); await idle();
  const sub = state.calls.filter((c) => c.kind === "reviewer").slice(-3);
  const resp2 = await page.evaluate(() => buildResponseDoc());
  ok("G Begutachtung", "Antwortschreiben nennt bewusst nicht übernommene Kommentare mit Begründung des Herausgebers", /Nicht übernommen\. Begründung/.test(resp2));
  ok("G Begutachtung", "Einreichungsgutachten: drei Rollen; methodische Transparenz bleibt Thema, auch wenn der Arbeitsablauf im Text ausgeblendet ist", sub.map((c) => c.role).sort().join() === "A,B,C" && sub.every((c) => /Methodological transparency is in scope/.test(c.prompt) && !/OUT OF SCOPE/.test(c.prompt)));
  const gap = await page.evaluate(() => { S.project.mode = "submission"; const c = visibleClaims().find((x) => x.cited); Object.assign(c, { verdict: "unsupported", done: false, human: null, selected: true }); return stageGaps("pruefung"); });
  ok("C Aussagen", "Modus Einreichung: Freigabe gesperrt, solange nicht gestützte Aussagen weder überarbeitet noch bestätigt sind", /Aussagen sind nicht gestützt/.test(gap || ""), gap);
  const appr = await page.evaluate(() => { visibleClaims().filter((c) => NEEDS_WORK.has(c.verdict) && !claimResolved(c)).forEach((c) => setClaimHuman(c, "approved")); return stageGaps("pruefung"); });
  ok("C Aussagen", "Nach deiner Bestätigung der offenen Aussagen ist die Freigabe möglich", appr === null, appr);
  /* review stability: parallel reviewers, failure of one reviewer, partial answers, single review */
  const keepPanel = await page.evaluate(() => JSON.stringify(S.review.panel));
  state.reviewerDelayMs = 900; state.failReviewerRole = "B";
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific"); }); await page.waitForTimeout(200); await idle();
  const par = await page.evaluate(() => { const P0 = S.review.panel; return { a: P0.reviewers.A && P0.reviewers.A.issues.length, bFailed: !!(P0.reviewers.B && P0.reviewers.B.failed), direct: !!(P0.editor && P0.editor.direct), plan: P0.editor ? P0.editor.plan.length : -1, task: S.tasks.items[0].status, warn: !!document.querySelector(".note.warn") && /Nur diese Gutachten wiederholen/.test(document.body.textContent) }; });
  const pr = state.requests.filter((r) => r.kind === "reviewer").slice(-2);
  ok("G Stabilität", "Gutachter arbeiten parallel (Anfragen überlappen zeitlich)", pr.length === 2 && pr[1].t0 < pr[0].t1 && pr[0].t0 < pr[1].t1, JSON.stringify(pr.map((r) => [r.role, r.t0 % 100000, r.t1 % 100000])));
  ok("G Stabilität", "Fällt ein Gutachter aus, entsteht trotzdem ein Gutachten: Punkte des anderen gespeichert, Revisionsplan direkt daraus, Aufgabe abgeschlossen, Wiederholen-Schaltfläche sichtbar", par.a === 2 && par.bFailed && par.direct && par.plan === 2 && par.task === "completed" && par.warn, JSON.stringify(par));
  state.failReviewerRole = null; const nRev = state.calls.filter((c) => c.kind === "reviewer").length;
  await page.evaluate(() => { const P0 = S.review.panel; doReviewPanel(P0.mode); }); await page.waitForTimeout(200); await idle();
  const rep2 = await page.evaluate(() => { const P0 = S.review.panel; return { b: P0.reviewers.B && !P0.reviewers.B.failed && P0.reviewers.B.issues.length, direct: !!P0.editor.direct, plan: P0.editor.plan.length }; });
  const newRev = state.calls.filter((c) => c.kind === "reviewer").slice(nRev);
  ok("G Stabilität", "Wiederholen ruft nur den ausgefallenen Gutachter erneut auf; danach führt der Herausgeber beide Gutachten zusammen", newRev.length === 1 && newRev[0].role === "B" && rep2.b === 2 && !rep2.direct && rep2.plan === 3, JSON.stringify({ calls: newRev.map((c) => c.role), rep2 }));
  state.streamErrorReviewerRole = "A";
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific"); }); await page.waitForTimeout(200); await idle();
  const pa = await page.evaluate(() => { const P0 = S.review.panel; return { a: P0.reviewers.A && { partial: P0.reviewers.A.partial, n: P0.reviewers.A.issues.length, failed: !!P0.reviewers.A.failed }, b: P0.reviewers.B && P0.reviewers.B.issues.length, plan: P0.editor ? P0.editor.plan.length : -1 }; });
  ok("G Stabilität", "Bricht die Verbindung während eines Gutachtens ab, werden alle vollständig übertragenen Punkte als „unvollständig“ gespeichert und genutzt", pa.a && pa.a.partial && pa.a.n === 1 && !pa.a.failed && pa.b === 2 && pa.plan > 0, JSON.stringify(pa));
  state.streamErrorReviewerRole = null; state.reviewerDelayMs = 0;
  const nSingle = state.calls.filter((c) => c.kind === "reviewer" || c.kind === "editor").length;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("single"); }); await page.waitForTimeout(200); await idle();
  const sg = await page.evaluate(() => { const P0 = S.review.panel; return { mode: P0.mode, roles: Object.keys(P0.reviewers), plan: P0.editor.plan.length, direct: P0.editor.direct, quick: MODES.quick.review }; });
  const sgCalls = state.calls.filter((c) => c.kind === "reviewer" || c.kind === "editor").slice(nSingle);
  ok("G Begutachtung", "Einzelgutachten (wie Version 2.2): ein umfassender Gutachter, Revisionsplan ohne zusätzliche Herausgeberanfrage; Standard im Modus Schnell", sg.mode === "single" && sg.roles.join() === "X" && sg.plan === 3 && sg.direct && sgCalls.length === 1 && /You are the only reviewer/.test(sgCalls[0].prompt) && sg.quick === "single", JSON.stringify(sg));
  await page.evaluate((j) => { S.review.panel = JSON.parse(j); return Store.save(P.part(S.project.id, "review"), S.review); }, keepPanel);

  /* ===================== v2.5 Part 1: section-wise review that survives interruptions ===================== */
  const revOf = (from) => state.requests.slice(from).filter((r) => r.kind === "reviewer");
  const panelState = () => page.evaluate(() => { const P0 = S.review.panel; const roles = Object.keys(P0.reviewers).sort();
    return { scope: P0.scope, parts: P0.partIds.length, roles, editor: !!P0.editor, plan: P0.editor ? P0.editor.plan.length : -1, notices: (P0.notices || []).map((n) => n.code), task: S.tasks.items[0].status, label: S.tasks.items[0].label,
      st: Object.fromEntries(roles.map((r) => [r, P0.partIds.map((id) => (P0.reviewers[r].parts[id] || {}).status || "-").join(",")])),
      issues: Object.fromEntries(roles.map((r) => [r, P0.reviewers[r].issues.map((x) => ({ id: x.id, sev: x.severity, sec: x.section, parts: (x.parts || []).length, q: x.quote }))])) }; });
  await page.evaluate(() => { S.settings.reviewScope = "sections"; S.settings.reviewConcurrency = 2; S.stage = "pruefung"; render(); });
  let r0v = state.requests.length;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific", "sections"); }); await page.waitForTimeout(200); await idle();
  const sw = await panelState(); const swReq = revOf(r0v);
  const nSecs = sw.parts - 1;
  ok("G Abschnittsweise", "Abschnittsweise Begutachtung (Standard; seit 2.6 ein Gruppenaufruf für beide Gutachter, hier mit einem Abschnitt je Gruppe): ein Aufruf pro Abschnitt und ein Gesamtdurchgang je Gutachter, alle Teile gespeichert, danach Herausgeber", sw.scope === "sections" && nSecs >= 3 && swReq.filter((r) => r.scope === "section").length === nSecs && swReq.filter((r) => r.scope === "section").every((r) => r.role === "G") && swReq.filter((r) => r.scope === "global").length === 2 && Object.values(sw.st).every((x) => x.split(",").every((y) => y === "done")) && sw.editor && sw.task === "completed", JSON.stringify({ parts: sw.parts, st: sw.st, task: sw.task }));
  const secReq = swReq.filter((r) => r.scope === "section"), gloReq = swReq.filter((r) => r.scope === "global");
  ok("G Abschnittsweise", "Kein Abschnittsaufruf fordert mehr als 5000 Tokens an, der Gesamtdurchgang höchstens 9500", secReq.length && gloReq.length && secReq.every((r) => r.max_tokens <= 5000 && r.effort === "low") && gloReq.every((r) => r.max_tokens <= 9500 && r.effort === "medium"), JSON.stringify({ sec: [...new Set(secReq.map((r) => r.max_tokens))], glo: [...new Set(gloReq.map((r) => r.max_tokens))] }));
  const firstAll = swReq.slice().sort((a, b) => a.t0 - b.t0);
  ok("G Abschnittsweise", "Gemeinsamer Präfix als Cache-Block; zuerst ein Aufruf (seit 2.6 einer für alle Gutachter), die übrigen erst nach dessen Antwort", swReq.every((r) => r.cached) && firstAll.slice(1).every((r) => r.t0 >= firstAll[0].t1), JSON.stringify(firstAll.slice(0, 3).map((r) => [r.role, r.t0 % 100000, r.t1 % 100000])));
  const aMerged = sw.issues.A.find((x) => x.parts === 2);
  ok("G Abschnittsweise", "Zusammenführung ohne Modellaufruf: zwei Punkte zum selben Abschnitt mit überlappendem Zitat werden zu einem (schwererer Schweregrad bleibt)", aMerged && aMerged.sev === "major" && sw.issues.A.length === 2 && sw.issues.B.length === 2, JSON.stringify(sw.issues.A));
  const mergeUnit = await page.evaluate(() => { const m = mergeIssues([{ severity: "minor", section: "2 Methoden", quote: "die Stichprobe war klein und nicht repräsentativ", issue_de: "A", part: "s1" }, { severity: "major", section: "Methoden", quote: "Die Stichprobe war klein und nicht repräsentativ für die Population", issue_de: "B", part: "global" }, { severity: "minor", section: "Methoden", quote: "ganz andere Stelle im Text hier", issue_de: "C", part: "s1" }]); return m.map((x) => [x.severity, x.parts.length, x.issue_de]); });
  ok("G Abschnittsweise", "Zusammenführung: Nummerierung der Überschrift wird ignoriert, nicht überlappende Zitate bleiben getrennt, Sortierung nach Schweregrad", mergeUnit.length === 2 && mergeUnit[0][0] === "major" && mergeUnit[0][1] === 2 && /Ergänzend: A/.test(mergeUnit[0][2]) && mergeUnit[1][2] === "C", JSON.stringify(mergeUnit));
  const swPrompt = state.calls.filter((c) => c.kind === "reviewer" && /REVIEW SCOPE: SECTION GROUP/.test(c.prompt)).pop().prompt;
  const glPrompt = state.calls.filter((c) => c.kind === "reviewer" && /REVIEW SCOPE: MANUSCRIPT MAP/.test(c.prompt)).pop().prompt;
  ok("G Abschnittsweise", "Abschnittsaufruf: Kontext, Gliederung mit Rolle und Funktion, Nachbarabsätze und nur die Quellen des Abschnitts; höchstens 2 Punkte (seit 2.6) und kompakte Ausgabe", /OUTLINE OF THE MANUSCRIPT/.test(swPrompt) && /\[role: /.test(swPrompt) && /END OF THE PRECEDING SECTION/.test(swPrompt) && /At most 2 issues/.test(swPrompt) && /SOURCE LEGEND \(keys cited in this section\)/.test(swPrompt) && /at most 40 words/.test(swPrompt) && /without indentation/.test(swPrompt) && !/"verdict_de"/.test(swPrompt));
  ok("G Abschnittsweise", "Gesamtdurchgang: kompakte Karte mit allen Überschriften, Einleitung und Schluss vollständig; höchstens 5 Makropunkte (seit 2.6), nur hier Gesamturteil (höchstens 80 Wörter)", /MANUSCRIPT MAP/.test(glPrompt) && /At most 5 issues/.test(glPrompt) && /"verdict_de"/.test(glPrompt) && /at most 80 words/.test(glPrompt) && /paragraphs? omitted/.test(glPrompt));
  /* 429 once: from then on one call at a time, review complete, message visible in the panel */
  state.reviewerDelayMs = 250; state.rate429At = 2; state.secSeen429 = 0; state.req429 = null; r0v = state.requests.length;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific", "sections"); }); await page.waitForTimeout(200); await idle();
  state.reviewerDelayMs = 0;
  const rl = await panelState(); const rlReq = revOf(r0v).filter((r) => r.status !== 429).sort((a, b) => a.t0 - b.t0);
  const retry429 = rlReq.find((r) => state.req429 && r.role === state.req429.role && r.sec === state.req429.sec && r.t0 > state.t429);
  const late = retry429 ? rlReq.filter((r) => r.t0 >= retry429.t1) : [];
  ok("G Abschnittsweise", "Erster HTTP 429: ab dann ein Aufruf nach dem anderen, die Begutachtung wird vollständig", state.req429 && retry429 && late.length >= 3 && late.every((r, i) => i === 0 || late[i - 1].t1 <= r.t0 + 5) && rl.notices.includes("http_429") && rl.editor && Object.values(rl.st).every((x) => !/failed|interrupted/.test(x)), JSON.stringify({ late: late.map((r) => [r.role, r.t0 % 100000, r.t1 % 100000]), notices: rl.notices, st: rl.st }));
  const vis429 = await page.evaluate(() => { S.stage = "pruefung"; render(); const el = document.querySelector("#rv-diag"); return { text: el ? el.textContent : "", visible: !!(el && el.offsetParent) }; });
  ok("G Abschnittsweise", "Die Meldung zu HTTP 429 ist im Panel ohne Tooltip sichtbar", vis429.visible && vis429.text.includes("Ratenlimit des API-Kontos erreicht. Die Gutachten laufen jetzt nacheinander."), vis429.text.slice(0, 200));
  /* stream breaks in the third section call (every attempt): status "unterbrochen"; "Fortsetzen" runs only the open part */
  state.breakSection = 3; state.secSeen = 0; state.breakKey = null;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific", "sections"); }); await page.waitForTimeout(200); await idle();
  const br = await panelState();
  const brUi = await page.evaluate(() => ({ banner: !!document.querySelector("#resume-banner"), diag: (document.querySelector("#rv-diag") || {}).textContent || "", chips: (document.querySelector("#rv-chips") || {}).textContent || "" }));
  const brokenTries = state.requests.filter((r) => r.broken).length;
  state.breakSection = 0; state.breakKey = null; const c0 = state.calls.length;
  await page.evaluate(() => document.querySelector("#resume-go").click()); await page.waitForTimeout(200); await idle();
  const brAfter = state.calls.slice(c0); const br2 = await panelState();
  ok("A Wiederaufnahme", "Stream bricht im dritten Abschnittsaufruf ab: nach drei Wiederholungen Teil „unterbrochen“ (nicht fehlgeschlagen; seit 2.6 derselbe Gruppenteil bei beiden Gutachtern), Fortsetzen mit einem Tipp angeboten", brokenTries === 4 && br.task === "interrupted" && new Set(Object.values(br.st).map((x) => x.split(",").map((y, i) => y === "interrupted" ? i : -1).filter((i) => i >= 0).join())).size === 1 && Object.values(br.st).every((x) => x.split(",").filter((y) => y === "interrupted").length === 1) && !br.editor && brUi.banner && /unterbrochen/.test(brUi.chips) && /Bildschirmsperre oder App-Wechsel/.test(brUi.diag), JSON.stringify({ brokenTries, st: br.st, task: br.task, banner: brUi.banner }));
  ok("A Wiederaufnahme", "Nach „Fortsetzen“ laufen nur die offenen Teile (ein Gutachteraufruf), danach der Herausgeber; Begutachtung vollständig", brAfter.filter((c) => c.kind === "reviewer").length === 1 && brAfter.filter((c) => c.kind === "editor").length === 1 && br2.editor && br2.task === "completed" && Object.values(br2.st).every((x) => x.split(",").every((y) => y === "done")), JSON.stringify({ calls: brAfter.map((c) => c.kind + (c.role || "")), st: br2.st }));
  /* page hidden during a call: part "unterbrochen", continued automatically when the page is visible again */
  state.hideAt = 2; state.secSeenHide = 0;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific", "sections"); });
  await page.waitForFunction(() => { const P0 = S.review.panel; return P0 && Object.values(P0.reviewers).some((g) => Object.values(g.parts || {}).some((x) => x.status === "interrupted")); }, null, { timeout: 30000 });
  const hd = await page.evaluate(() => ({ busy: !!S.busy, chips: (document.querySelector("#rv-chips") || {}).textContent || "", failed: Object.values(S.review.panel.reviewers).some((g) => Object.values(g.parts || {}).some((x) => x.status === "failed")) }));
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__vis = "visible"; document.dispatchEvent(new Event("visibilitychange")); }); await idle();
  const hd2 = await panelState(); const hlog = await page.evaluate(async () => (await loadAiLogs(S.project.id)).filter((l) => l.hidden && l.code === "stream_error").length);
  ok("A Sichtbarkeit", "Seite während eines Aufrufs verborgen: Teil „unterbrochen“ statt „fehlgeschlagen“, danach automatische Fortsetzung, Begutachtung vollständig; das KI-Protokoll vermerkt die verborgene Seite", hd.busy && !hd.failed && /unterbrochen/.test(hd.chips) && hd2.editor && hd2.task === "completed" && Object.values(hd2.st).every((x) => x.split(",").every((y) => y === "done")) && hlog >= 1, JSON.stringify({ hd, st: hd2.st, hlog }));
  const le = await page.evaluate(() => { openSettings(); const t = lastErrorText(); const btnOk = !!document.querySelector("#copy-last-error"); S.view = "project"; render(); return { t, btnOk }; });
  ok("A Sichtbarkeit", "Einstellungen: „Letzten Fehler kopieren“ mit Aufgabe, Modell, Fehlercode, Dauer, max_tokens, Zeit und Sichtbarkeit; ohne Schlüssel und ohne Manuskripttext", le.btnOk && /Aufgabe: /.test(le.t) && /Fehlercode: stream_error/.test(le.t) && /max_tokens: \d+/.test(le.t) && /verborgen: ja/.test(le.t) && !/sk-ant/.test(le.t) && !/\[@R\d/.test(le.t), le.t.replace(/\n/g, " | ").slice(0, 300));
  const wk = await page.evaluate(() => { const calls = []; const keep = navigator.wakeLock; Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => { calls.push("req"); return { released: false, release: async () => { calls.push("rel"); } }; } } });
    return new Promise((res) => { run("Wachtest", async () => { calls.push("hint:" + !!document.querySelector("#run-awake")); await sleep(30); }, { kind: "reporting" }).then(() => { Object.defineProperty(navigator, "wakeLock", { configurable: true, value: keep }); res(calls); }); }); });
  ok("A Sichtbarkeit", "keepAwake: Bildschirmsperre beim Start angefordert und am Ende freigegeben; Hinweis „Bildschirm eingeschaltet lassen“ bei langen Läufen", wk.join() === "req,hint:true,rel", wk.join());
  await page.evaluate((j) => { S.review.panel = JSON.parse(j); S.settings.reviewScope = "sections"; return Store.save(P.part(S.project.id, "review"), S.review); }, keepPanel);
  /* journal, declarations, export package */
  await page.evaluate(() => { S.project.guidelines = "Perspectives: up to 1300 words, abstract 150 words unstructured. Required: conflict of interest, funding, AI use, data availability."; }); await page.evaluate(() => run("Zeitschriftenprofil", journalCore)); await idle();
  const jp = await page.evaluate(() => ({ J: S.project.journalProfile, gaps: (() => { S.stage = "export"; render(); return [...document.querySelectorAll(".panel .row.small")].map((x) => x.textContent).filter((t) => /Erklärungen|Zeitschriftenprofil|Wortgrenze/.test(t)); })() }));
  ok("I Zeitschrift", "Anforderungen aus eingefügten Richtlinien übernommen und als nicht extern verifiziert gekennzeichnet; Bereitschaft prüft Wortgrenze und Erklärungen", jp.J.wordLimit === 1300 && jp.J.verified === false && jp.J.declarations.length === 4 && jp.gaps.some((t) => /nicht extern verifiziert/.test(t)) && jp.gaps.some((t) => /Verlangte Erklärungen fehlen/.test(t)), JSON.stringify(jp.gaps));
  await page.evaluate(() => { S.project.declarations = Object.assign(S.project.declarations || {}, { coi: "The authors declare no competing interests.", funding: "No funding (test)." }); approveStage("pruefung", false); goStage("export"); }); await clearToasts(); await shot("14-export", true);
  const pkg = await page.evaluate(async () => { const b = await buildPackage(); return Array.from(new Uint8Array(await b.arrayBuffer())); });
  const z = await JSZip.loadAsync(Buffer.from(pkg)); const names = Object.keys(z.files);
  const docx = await JSZip.loadAsync(await z.file(names.find((n) => /\.docx$/.test(n))).async("nodebuffer")); const dx = await docx.file("word/document.xml").async("string");
  const csl = JSON.parse(await z.file("references.csl.json").async("string")); const allTxt = (await Promise.all(names.filter((n) => !/\.docx$/.test(n) && !z.files[n].dir).map((n) => z.file(n).async("string")))).join("\n");
  ok("I Export", "Einreichungspaket enthält Manuskript, Literatur (BibTeX, CSL-JSON), Suchprotokoll, Evidenzregister, Aussagenprüfung, Bewertung, Revisionsverlauf und Antwortschreiben", ["references.csl.json", "search-log.md", "search-log.csv", "evidence-ledger.csv", "claims-verification.csv", "appraisal.csv", "revision-history.md", "response-to-reviewers.md", "pruefbericht.md", "audit.json", "latex/main.tex", "latex/references.bib"].every((n) => names.includes(n)), names.join(", "));
  ok("I Export", "Erklärungen im Word-Manuskript; CSL-JSON gültig; keine API-Schlüssel im Paket", /Declarations/.test(dx) && /no competing interests/.test(dx) && csl.length >= 3 && csl[0].author && csl[0].issued && !/sk-ant-|sk-test/.test(allTxt));
  const searchLog = await z.file("search-log.md").async("string");
  ok("I Export", "Suchprotokoll im Paket entspricht den tatsächlichen Suchläufen", ["PubMed", "OpenAlex", "Semantic Scholar"].every((s) => searchLog.includes(s)));
  fs.writeFileSync(path.join(OUT, "benchmark-package.zip"), Buffer.from(pkg));
  metrics.benchmark = await page.evaluate(() => ({ usage: S.project.usage, words: msWordStats(), claims: visibleClaims().length, tasks: S.tasks.items.length }));
  const reqsB = state.requests.slice();
  metrics.benchmarkRequests = { n: reqsB.length, sumMaxTokens: reqsB.reduce((x, r) => x + r.max_tokens, 0), v22Equivalent: reqsB.length * 32000, byKind: state.calls.reduce((m, c) => { m[c.kind] = (m[c.kind] || 0) + 1; return m; }, {}), promptChars: state.calls.reduce((x, c) => x + c.len, 0) };
  ok("A Budget", "Summe der angeforderten Token-Obergrenzen im Benchmark deutlich unter dem Wert, den v2.2 für dieselben Aufrufe reserviert hätte (≥ 32000 je Aufruf)", metrics.benchmarkRequests.sumMaxTokens < metrics.benchmarkRequests.v22Equivalent * 0.6, metrics.benchmarkRequests.sumMaxTokens + " gegenüber " + metrics.benchmarkRequests.v22Equivalent);
  /* v2.5: reload in the middle of a section-wise review */
  state.reloadAfterReviewer = 4; state.revSeen = 0;
  await page.evaluate(() => { S.review.panel = null; doReviewPanel("scientific", "sections"); });
  await page.waitForTimeout(2500); await page.waitForFunction(() => typeof S !== "undefined" && C.ready && !S.loadingProjects, null, { timeout: 30000 });
  await installMocks(); state.holdReviewer = false;
  const rld = await page.evaluate(async (id) => { await openProject(id); S.stage = "pruefung"; render(); const P0 = S.review.panel; const parts = Object.values(P0.reviewers).flatMap((g) => P0.partIds.map((x) => g.parts[x]));
    return { banner: !!document.querySelector("#resume-banner"), text: (document.querySelector("#resume-banner") || {}).textContent || "", done: parts.filter((x) => x && x.status === "done").length, total: P0.partIds.length * 2, units: reviewUnits(P0), status: S.tasks.items[0].status }; }, pidB);
  const cR = state.calls.length;
  await page.evaluate(() => document.querySelector("#resume-go").click()); await page.waitForTimeout(200); await idle();
  const rld2 = await panelState(); const rldCalls = state.calls.slice(cR).filter((c) => c.kind === "reviewer").length;
  const ids = Object.values(rld2.issues).flat().map((x) => x.id); const texts = Object.values(rld2.issues).flat().map((x) => x.sec + "|" + x.q);
  ok("A Wiederaufnahme", "Neuladen mitten in der Begutachtung: Fortsetzen wird angeboten, nur offene Teile laufen (seit 2.6 ein Aufruf je offener Gruppe), keine doppelten Punkte", rld.banner && /Teilen fertig/.test(rld.text) && rld.done >= 2 && rld.done < rld.total && rldCalls === rld.units.open && rld.units.open > 0 && rld2.editor && new Set(ids).size === ids.length && rld2.issues.A.length === 2 && rld2.issues.B.length === 2, JSON.stringify({ rld, rldCalls, a: rld2.issues.A.length, b: rld2.issues.B.length }));

  /* ===================== B. Discovery failure paths and supplementary searches ===================== */
  state.s2Fail = true;
  const pidS = await newProject({ type: "scoping", question: "Wie wird kognitiver Abbau bei Menschen mit intellektueller Beeinträchtigung erfasst?", words: 1500, lang: "de", mode: "submission" });
  await page.evaluate(() => { S.project.strategy.useS2 = true; S.project.outlineHeadsTest = true; });
  state.outlineHeads = ["Einleitung", "Methoden", "Ergebnisse", "Diskussion"];
  a = await drive("screening"); if (process.env.DEBUG) console.log("DEBUG scoping drive:", JSON.stringify(a), await page.evaluate(() => JSON.stringify({ stage: S.stage, stages: S.project.stages, runs: S.project.searchRuns.length, recs: S.records.length, tasks: S.tasks.items.slice(0, 4).map((t) => [t.label, t.status, (t.errors[0] || {}).msg]) })));
  const s2 = await page.evaluate(() => ({ run: S.project.searchRuns.find((r) => r.source === "Semantic Scholar"), facts: processFacts(S.project, true), lib: S.records.length }));
  ok("B Discovery", "Fehler einer Datenbank wird protokolliert, die Suche läuft weiter, der Methodenteil erhält den ausdrücklichen Hinweis, diese Datenbank nicht als durchsucht darzustellen", s2.run && s2.run.error && s2.lib > 10 && /FAILED[^\n]*Semantic Scholar/.test(s2.facts), JSON.stringify(s2.run));
  state.s2Fail = false;
  await page.evaluate(() => approveAndContinue("screening")); await idle();
  const cit = await page.evaluate(async () => { await new Promise((r) => run("Zitationssuche", citationSearchCore).then(r)); const run0 = S.project.searchRuns.find((r) => r.method === "citation"); return { run: run0, seminal: S.records.filter((r) => r.citation && r.citation.seminal).length, facts: processFacts(S.project, true) }; });
  ok("B Discovery", "Zitationssuche vorwärts und rückwärts über OpenAlex: verbundene Arbeiten übernommen, Schlüsselpublikationen markiert, als ergänzende Suche getrennt dokumentiert", cit.run && cit.run.added >= 2 && cit.run.supplementary && cit.seminal >= 2 && /Supplementary searches, reported separately/.test(cit.facts), JSON.stringify({ added: cit.run && cit.run.added, seminal: cit.seminal }));
  const imp = await page.evaluate(async () => { const parsed = parseReferenceFile("x.ris", ["TY  - JOUR", "AU  - Import, Ina", "TI  - Testdatensatz Scopus: import record on dementia screening", "T2  - Journal of Test Data", "PY  - 2021", "DO  - 10.0000/rs-import.1", "ER  - "].join("\r\n")); await new Promise((r) => { importRefs(parsed, false, { db: "Scopus", query: "TITLE-ABS-KEY(dementia AND \"intellectual disability\")", date: "2026-11-20", total: "57" }); const t = setInterval(() => { if (!S.busy) { clearInterval(t); r(); } }, 50); }); return S.project.searchRuns.find((r) => r.source === "Scopus (Import)"); });
  ok("B Discovery", "Scopus-Export importiert mit Herkunft, Suchstring, Datum und Trefferzahl", imp && imp.total === 57 && /TITLE-ABS-KEY/.test(imp.query) && imp.searchDate === "2026-11-20" && imp.added === 1, JSON.stringify(imp));
  const cov = await page.evaluate(() => conceptCoverage(S.project).map((c) => c.name + ":" + c.status));
  ok("B Discovery", "Konzeptabdeckung je Suchblock bewertet (statt bloßer Trefferzahl)", cov.length === 3 && cov.every((c) => /:(good|thin|none)$/.test(c)), cov.join(", "));
  await page.evaluate(() => { S.records.filter((r) => !(r.screen && r.screen.decision)).forEach((r) => { r.screen = { decision: "exclude", by: "user", at: nowISO() }; }); });
  a = await drive("synthese");
  const oa = await page.evaluate(() => included().map((r) => r.oa).filter(Boolean));
  ok("B Discovery", "Unpaywall: offener Volltext gefunden; da der Server den Direktabruf verweigert, bleibt ein Link mit Hinweis statt eines erfundenen Volltexts", oa.length >= 1 && oa.every((x) => x.status === "open" && x.url && x.note), JSON.stringify(oa[0]));
  a = await drive("manuskript"); if (a && a.stage === "synthese") { await page.evaluate(() => approveAndContinue("synthese")); await idle(); a = await drive("manuskript"); }
  await page.evaluate(() => approveAndContinue("manuskript")); await idle(); a = await drive("pruefung");
  const scp = await page.evaluate(() => ({ rep: S.review.reporting, panel: S.review.panel && S.review.panel.mode, roles: S.review.panel && Object.keys(S.review.panel.reviewers) }));
  ok("E Berichtsstandard", "Scoping Review im Modus Einreichung: PRISMA-ScR-Vorprüfung mit 22 Items; „berichtet“ ohne auffindbare Stelle wird zu „teilweise“", scp.rep && scp.rep.name === "PRISMA-ScR" && scp.rep.items.length === 22 && scp.rep.items[1].status === "partial" && scp.rep.items[2].status === "not reported", JSON.stringify(scp.rep && scp.rep.items.slice(0, 3)));
  ok("G Begutachtung", "Scoping Review: Einreichungsgutachten mit drei Rollen", scp.panel === "submission" && scp.roles.sort().join() === "A,B,C");
  const scl = await page.evaluate(() => ({ ai: !!S.project.ledger.ai, conflicts: S.project.ledger.findings.filter((f) => (f.conflicts || []).length).length, grade: (S.project.synthesis.grade || []).length }));
  ok("C Evidenzregister", "Modus Einreichung: KI-Struktur des Evidenzregisters mit Widersprüchen und GRADE je Thema", scl.ai && scl.conflicts >= 1 && scl.grade >= 1, JSON.stringify(scl));
  ok("F Manuskript", "Modus Einreichung: Schreibprompt enthält die Vertrauenswürdigkeit der Evidenz je Thema (GRADE)", /CERTAINTY OF EVIDENCE PER THEME/.test(scWriteG = state.calls.filter((c) => c.kind === "write").pop().prompt));
  const scWrite = state.calls.filter((c) => c.kind === "write").pop().prompt;
  ok("D Artikeltyp", "Scoping-Logik im Schreibprompt: keine These über die Evidenz hinaus", /Map the extent, range and nature of the evidence/.test(scWrite));
  /* 100+ claims, no cap, checkpoint resume */
  const big = await page.evaluate(async () => {
    const sec = S.project.outline.find((s) => !s.headingOnly); const r = included()[0]; const sents = splitSentences(r.abstract);
    const txt = Array.from({ length: 104 }, (x, i) => sents[i % sents.length].replace(/\.$/, "") + " (variant " + i + ") [@" + r.key + "].").join(" ");
    setSectionText(sec.id, txt, "Test"); S.review.claims = []; return { n: extractClaims().length };
  });
  const cb = state.calls.filter((c) => c.kind === "claims").length;
  state.abortClaimsAfter = 2; state.claimsSeen = 0;
  await page.evaluate(() => { run("Quellenprüfung", claimsCore, { kind: "claims" }); }); await page.waitForTimeout(300); await idle();
  const part = await page.evaluate(() => ({ checked: S.review.claims.filter((c) => c.verdict).length, task: S.tasks.items[0].status }));
  await page.evaluate(() => resumeTask(openTasks().find((t) => t.resume === "claims"))); await idle();
  const fin = await page.evaluate(() => ({ checked: S.review.claims.filter((c) => c.verdict).length, total: S.review.claims.length }));
  const ca = state.calls.filter((c) => c.kind === "claims").length - cb;
  ok("C Aussagen", "Keine 90er-Grenze: alle " + big.n + " Aussagen geprüft (v2.2 hätte höchstens 90 geprüft)", fin.checked === fin.total && fin.total >= 104, JSON.stringify(fin));
  ok("A Wiederaufnahme", "Abgebrochene Aussagenprüfung: Zwischenstand gespeichert, Fortsetzen prüft nur offene Aussagen", part.task === "cancelled" && part.checked >= 16 && part.checked < fin.total && ca <= Math.ceil(fin.total / 8) + 3, JSON.stringify(part) + " Pakete gesamt " + ca);
  await page.evaluate(async (id) => { await deleteProject(id); }, pidS);

  /* ===================== H. Research memory and reuse ===================== */
  const pidH = await newProject({ type: "narrative", question: "Zweites Projekt mit überlappender Literatur", words: 1500, mode: "quick" });
  await page.evaluate(() => { S.records = __FIX.slice(0, 2).map((r, i) => Object.assign(JSON.parse(JSON.stringify(r)), { key: "R" + (i + 1), screen: { decision: "include", by: "user" }, extraction: null, evidence: [] })); S.project.nextKey = 3; return Promise.all(S.records.map(saveRecord)); });
  const ru0 = state.requests.length;
  await page.evaluate(async () => { await findReuse(); }); const cand = await page.evaluate(() => S.reuse.list.length);
  await page.evaluate(async () => { for (const x of [...S.reuse.list]) await applyReuse(x); });
  const reuse = await page.evaluate(() => ({ ex: included().filter((r) => r.extraction).length, flag: included().every((r) => r.reuse && !r.reuse.checked), gap: stageGaps("extraktion"), appr: included().filter((r) => r.appraisal).every((r) => !r.appraisal.approved) }));
  ok("H Gedächtnis", "Wiederverwendung: Extraktionen aus dem Benchmark-Projekt übernommen, ohne API-Aufruf, mit Herkunft; Etappe bleibt gesperrt, bis die Anwendbarkeit geprüft ist", cand === 2 && reuse.ex === 2 && reuse.flag && /noch nicht auf Anwendbarkeit geprüft/.test(reuse.gap || "") && reuse.appr && state.requests.length === ru0, JSON.stringify(reuse));
  await page.evaluate(() => openMemory()); await page.waitForFunction(() => S.memory); await clearToasts(); await shot("15-gedaechtnis", true);
  const mem = await page.evaluate(() => ({ shared: S.memory.items.filter((it) => new Set(it.uses.map((u) => u.pid)).size > 1).length, hyps: S.memory.hyps.length }));
  ok("H Gedächtnis", "Forschungsgedächtnis zeigt projektübergreifend genutzte Publikationen und gespeicherte Beiträge", mem.shared >= 2 && mem.hyps >= 1, JSON.stringify(mem));
  await page.evaluate(async (id) => { S.view = "home"; await deleteProject(id); }, pidH);

  /* ===================== J. Interface ===================== */
  await page.evaluate(async (id) => { await openProject(id); }, pidB);
  const ui = await page.evaluate(() => { render(); const rail = [...document.querySelectorAll(".rail .step .t")].map((x) => x.textContent); const unnamed = [...document.querySelectorAll("button")].filter((b) => !b.textContent.trim() && !b.getAttribute("title") && !b.getAttribute("aria-label")).length; return { rail, unnamed, mode: !!document.querySelector("button.chip.acc[title='Arbeitsmodus ändern']"), tasks: [...document.querySelectorAll(".proj-head .btn")].some((b) => /Aufgaben/.test(b.textContent)) }; });
  ok("J Oberfläche", "Workflow mit 9 Etappen sichtbar, Arbeitsmodus und Aufgaben im Kopfbereich, alle Schaltflächen benannt", ui.rail.length === 9 && ui.rail[4] === "Evidenzregister" && ui.mode && ui.tasks && ui.unnamed === 0, JSON.stringify(ui));
  await page.evaluate(() => showTasks()); await shot("16-aufgaben"); await page.evaluate(() => { document.querySelector("#modal").hidden = true; showCosts(); }); await shot("17-kosten"); await page.evaluate(() => { document.querySelector("#modal").hidden = true; });
  await page.setViewportSize({ width: 390, height: 820 }); await page.evaluate(() => goStage("evidenz")); await clearToasts();
  const mob = await page.evaluate(() => ({ fits: document.documentElement.scrollWidth <= window.innerWidth + 1, wide: [...document.querySelectorAll("#main *")].filter((el) => { const r = el.getBoundingClientRect(); return r.right > window.innerWidth + 1 && !el.closest(".tbl-wrap") && !el.closest(".rail"); }).slice(0, 6).map((el) => el.tagName + "." + el.className + " " + Math.round(el.getBoundingClientRect().right)) })); await shot("18-mobil");
  ok("J Oberfläche", "Schmale Ansicht (390 px) ohne horizontales Scrollen", mob.fits, JSON.stringify(mob.wide));
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.evaluate(() => { S.settings.theme = "dark"; applyTheme(); goStage("pruefung"); }); await clearToasts(); await shot("19-dunkel"); await page.evaluate(() => { S.settings.theme = "light"; applyTheme(); render(); });
  await page.evaluate(() => openSettings()); await clearToasts(); await shot("20-einstellungen", true);
  const settingsUi = await page.evaluate(() => [...document.querySelectorAll(".panel-h h3")].map((x) => x.textContent));
  ok("J Oberfläche", "Einstellungen: Aufgaben, Modelle und Token-Budgets als aufklappbarer Bereich", settingsUi.includes("Aufgaben, Modelle und Token-Budgets"));

  const lb = await page.evaluate(() => { const p = S.project; const t0 = p.type, d0 = p.describeWorkflow; p.type = "narrative"; p.describeWorkflow = false; const sec = { id: "mx", heading: "Methods", target_words: 200, keys: [] }; const a = promptWrite(p, sec, buildWriteContext(sec)); p.describeWorkflow = true; const b = promptWrite(p, sec, buildWriteContext(sec)); p.type = t0; p.describeWorkflow = d0; return { a: { basis: /LITERATURE BASIS: Summarise how the literature was identified in at most three sentences/.test(a), facts: /PROCESS FACTS/.test(a), dbs: (a.match(/You may name only these databases: ([^;]+);/) || [])[1] }, b: { facts: /PROCESS FACTS/.test(b) } }; });
  ok("F Arbeitsentwurf", "Methodenabschnitt im Arbeitsentwurf: Literaturbasis in höchstens drei allgemeinen Sätzen statt Prozessprotokoll; mit „Arbeitsablauf beschreiben“ weiterhin das vollständige Protokoll", lb.a.basis && !lb.a.facts && /PubMed/.test(lb.a.dbs || "") && lb.b.facts, JSON.stringify(lb));
  const stg = await page.evaluate(() => { const keep = JSON.stringify({ sm: S.settings.stageModels, mp: S.settings.modelPreset, mw: S.settings.modelWrite, mf: S.settings.modelFast, mq: S.settings.modelQuick, pt: S.settings.presetTasks });
    openSettings(); const rows = document.querySelectorAll("select[id^='sm-']").length; const presets = ["balanced", "quality", "economy"].every((k) => document.getElementById("preset-" + k));
    applyPreset("quality"); const q = { write: routeModel("write").model, review: routeModel("review").model, screen: routeModel("screen").model, titles: routeModel("titlescreen").model, rev: reviewerModel("A") };
    applyPreset("balanced"); const b = { write: routeModel("write").model, search: routeModel("strategy").model, extract: routeModel("appraise").model };
    S.settings.stageModels.search = "claude-opus-5-5"; const own = routeModel("calibrate").model; S.settings.taskCfg = { calibrate: { model: "claude-haiku-5-5" } }; const task = routeModel("calibrate").model; S.settings.taskCfg = {};
    const k = JSON.parse(keep); Object.assign(S.settings, { stageModels: k.sm, modelPreset: k.mp, modelWrite: k.mw, modelFast: k.mf, modelQuick: k.mq, presetTasks: k.pt }); render(); return { rows, presets, q, b, own, task }; });
  ok("J Einstellungen", "Modell je Arbeitsschritt (11 Schritte) mit Voreinstellungen; Voreinstellung, eigene Wahl je Schritt und Einzelaufgabe wirken in dieser Rangfolge auf das Routing", stg.rows === 11 && stg.presets && stg.q.write === "claude-fable-5-2" && stg.q.review === "claude-fable-5-2" && stg.q.rev === "claude-fable-5-2" && stg.q.screen === "claude-sonnet-5-5" && stg.q.titles === "claude-sonnet-5-5" && stg.b.write === "claude-opus-5-5" && stg.b.search === "claude-sonnet-5-5" && stg.b.extract === "claude-sonnet-5-5" && stg.own === "claude-opus-5-5" && stg.task === "claude-haiku-5-5", JSON.stringify(stg));
  const errs = log.filter((l) => /PAGEERROR/.test(l));
  /* ===================== v2.5 Part 2: core and supplementary sources ===================== */
  const coreSeed = (n, o) => page.evaluate(async ({ n, o }) => {
    S.view = "home"; S.project = null; S.np = Object.assign(defaultNp(), o); await createProject();
    const designs = ["cohort study", "randomized controlled trial", "qualitative interview study", "cross-sectional survey", "case report"];
    S.records = Array.from({ length: n }, (_, i) => ({ key: "R" + (i + 1), title: "Kernquellentest Studie " + (i + 1) + " zu kognitivem Abbau", year: String(1995 + (i % 30)), journal: "Journal of Intellectual Disability Research", authors: [{ last: "Autorin" + (i + 1), fore: "Anna", initials: "A" }],
      abstract: "Study " + (i + 1) + " examined adults with intellectual disability in setting " + (i % 6) + ". The main finding of study " + (i + 1) + " was a moderate association with cognitive decline. " + "Further methodological details are reported in the full paper. ".repeat(25), sources: ["PubMed"], verified: "pubmed", prepAt: new Date().toISOString(),
      screen: { decision: "include", ai: "include", by: "ai", relevance: 1 + (i % 5), design: designs[i % 5], reason_de: "passt" } }));
    S.project.nextKey = n + 1;
    for (const r of S.records) await saveRecord(r);
    return S.project.id;
  }, { n, o });
  const pidK = await coreSeed(120, { type: "narrative", question: "Wie verändert sich die Kognition im Alter bei Menschen mit intellektueller Beeinträchtigung?", words: 6000, lang: "de" });
  const k1 = await page.evaluate(() => { syncCore(); const inc = included(); return { inc: inc.length, core: inc.filter(isCore).length, supp: inc.filter((r) => !isCore(r)).length, max: maxCoreOf(S.project), sel: !!(S.project.coreSel && S.project.coreSel.at), active: S.project.coreActive }; });
  const kq0 = state.requests.length; const kc0 = state.calls.length;
  await page.evaluate(() => doExtract(false)); await idle();
  const k2 = await page.evaluate(() => { const inc = included(); return { fullCore: inc.filter((r) => isCore(r) && r.extraction && !r.extraction.short).length, shortSupp: inc.filter((r) => !isCore(r) && r.extraction && r.extraction.short).length,
    suppNoQuotes: inc.filter((r) => !isCore(r)).every((r) => !(r.evidence || []).length), ledger: (buildLedger(), (S.project.ledger.findings || []).every((f) => isCore(recByKey(f.key)))), appr: included().filter(fullExtracted).length, gap: stageGaps("extraktion") }; });
  const shortReqs = state.requests.slice(kq0).filter((r) => r.kind === "extract_short"); const fullReqs = state.requests.slice(kq0).filter((r) => r.kind === "extract");
  const shortCalls = state.calls.slice(kc0).filter((c) => c.kind === "extract_short");
  const shortKeys = shortCalls.flatMap((c) => [...c.prompt.matchAll(/=== \[(R\d+)\]/g)].map((m) => m[1]));
  const k3 = await page.evaluate(() => {
    const p = S.project; const inc = included().filter((r) => r.extraction); const pr = synthesisPrompt(p, inc, {});
    const supp = inc.filter((r) => !isCore(r)); const core = inc.filter(isCore);
    const sIdx = pr.indexOf("SUPPLEMENTARY SOURCES ("); const block = sIdx >= 0 ? pr.slice(sIdx, pr.indexOf("\n\n", sIdx + 30) > 0 ? pr.indexOf("\n\n", sIdx + 30) : undefined) : "";
    const oneLine = supp.every((r) => pr.split("[" + r.key + "]").length === 2 && block.includes("[" + r.key + "]") && !new RegExp("\\[" + r.key + "\\][^\\n]*\\n {2}").test(pr));
    const coreFull = core.every((r) => new RegExp("\\[" + r.key + "\\][^\\n]*\\n {2}Design: ").test(pr));
    return { len: pr.length, oneLine, coreFull, suppN: supp.length };
  });
  ok("K Kernquellen", "Narratives Review mit 120 eingeschlossenen Studien: 50 Kern, 70 Ergänzung; Auswahl mit Zeitstempel gespeichert", k1.inc === 120 && k1.core === 50 && k1.supp === 70 && k1.max === 50 && k1.sel && k1.active === true, JSON.stringify(k1));
  ok("K Kernquellen", "Kernquellen vollständig extrahiert (Belegstellen, Bewertung, Evidenzregister), Ergänzungsquellen nur als Kurzextraktion in Zehnerpaketen mit 1500 sichtbaren Ausgabetokens", k2.fullCore === 50 && k2.shortSupp === 70 && k2.suppNoQuotes && k2.ledger && k2.appr === 50 && !k2.gap && shortReqs.length === 7 && shortReqs.every((r) => r.max_tokens === 1500 + 2500) && fullReqs.length === 17 && new Set(shortKeys).size === 70 && shortKeys.every((k) => Number(k.slice(1)) > 0),
    JSON.stringify({ k2, short: shortReqs.length, caps: [...new Set(shortReqs.map((r) => r.max_tokens))], full: fullReqs.length, keys: new Set(shortKeys).size }));
  ok("K Kernquellen", "Synthese-Prompt bleibt unter 250 000 Zeichen; Ergänzungsquellen erscheinen nur als Einzeiler, Kernquellen mit Extraktion", k3.len < 250000 && k3.oneLine && k3.coreFull && k3.suppN === 70, JSON.stringify(k3));
  /* 2.5 size guard: inflate the core evidence until the prompt exceeds the limit */
  const k4 = await page.evaluate(() => {
    const inc = included().filter((r) => r.extraction); const keep = new Map();
    for (const r of inc.filter(isCore)) { keep.set(r.key, { ev: r.evidence, mf: r.extraction.main_findings }); r.extraction.main_findings = "Long finding text. ".repeat(130); r.evidence = [0, 1, 2].map((j) => ({ claim: "c", quote: ("Verbatim passage " + j + " of " + r.key + " with many words. ").repeat(40), vstatus: "exact", location: "S. 3" })); }
    const lg0 = S.log.entries.length; const pr = synthesisPrompt(S.project, inc, {}); const full0 = promptSynthesis(S.project, inc, { level: PROMPT_LEVELS[0] }).length;
    const log = S.log.entries.slice(lg0).map((e) => e.text).find((t) => /gekürzt/.test(t)) || "";
    for (const r of inc.filter(isCore)) { const k = keep.get(r.key); r.evidence = k.ev; r.extraction.main_findings = k.mf; }
    return { full0, len: pr.length, log };
  });
  ok("K Kernquellen", "Zu großer Prompt: Abstracts werden gekürzt (700, 400, 0), danach wörtliche Belege; die Kürzung steht im Protokoll", k4.full0 > 250000 && k4.len <= 250000 && /Abstracts auf 0 Zeichen/.test(k4.log) && /wörtliche Belege auf/.test(k4.log), JSON.stringify({ full0: k4.full0, len: k4.len, log: k4.log }));
  /* pin a low-ranked source */
  const k5 = await page.evaluate(() => {
    const p = S.project; const rk = rankCore(included(), "extract"); const low = rk[rk.length - 1].r; const wasCore = isCore(low);
    setCore(low, true, true); const afterPin = { core: isCore(low), n: included().filter(isCore).length };
    reselectCore(); const afterReselect = isCore(low);
    p.maxCore = 30; reselectCore(); const afterMax = { core: isCore(low), n: included().filter(isCore).length };
    const sw = coreProposal(); p.maxCore = null; reselectCore();
    return { key: low.key, wasCore, afterPin, afterReselect, afterMax, notRemoved: !sw || !sw.remove.includes(low.key), n: included().filter(isCore).length, pin: low.corePin === true };
  });
  ok("K Kernquellen", "Eine angeheftete Quelle bleibt Kern, auch bei niedrigstem Rangwert, nach neuer Auswahl und bei kleinerem Maximum", !k5.wasCore && k5.afterPin.core && k5.afterPin.n === 50 && k5.afterReselect && k5.afterMax.core && k5.afterMax.n === 30 && k5.notRemoved && k5.n === 50 && k5.pin, JSON.stringify(k5));
  /* display in screening and extraction, toggle per source, swap after confirmation */
  const k6 = await page.evaluate(async () => {
    const p = S.project; Object.assign(p.stages, { konzept: "approved", suche: "approved", screening: "approved" }); S.stage = "screening"; render(); const t1 = (document.querySelector("#core-count") || {}).textContent || "";
    const c = included().find((r) => isCore(r) && !r.corePin); const box = document.querySelector("#core-" + c.key); box.checked = false; box.dispatchEvent(new Event("change"));
    const t2 = (document.querySelector("#core-count") || {}).textContent || ""; const kept = c.core === false && c.coreBy === "user";
    S.stage = "extraktion"; render(); const inEx = !!document.querySelector("#core-count") && !!document.querySelector("#pin-" + c.key);
    document.querySelector("#core-" + c.key).checked = true; document.querySelector("#core-" + c.key).dispatchEvent(new Event("change"));
    const t3 = (document.querySelector("#core-count") || {}).textContent || "";
    const r1 = included().find((r) => !isCore(r) && !coreFixed(r)); const r2 = included().find((r) => isCore(r) && !coreFixed(r));
    p.coreSwap = { at: nowISO(), add: [r1.key], remove: [r2.key], sig: "t" }; render(); const shown = !!document.querySelector("#core-swap");
    const before = { r1: isCore(r1), r2: isCore(r2) };
    document.querySelector("#core-swap-apply").click(); await new Promise((r) => setTimeout(r, 50));
    return { t1, t2, t3, kept, inEx, shown, before, after: { r1: isCore(r1), r2: isCore(r2) }, n: included().filter(isCore).length, needs: needsExtraction(r1) === !!(r1.extraction && r1.extraction.short), selBy: p.coreSel.by };
  });
  ok("K Kernquellen", "Anzeige „Kernquellen n von höchstens 50“ mit Schalter je Quelle in Screening und Extraktion; Tausch nach der Extraktion erst nach Bestätigung", /Kernquellen 50 von höchstens 50/.test(k6.t1) && /Kernquellen 49 von höchstens 50/.test(k6.t2) && /Kernquellen 50 von höchstens 50/.test(k6.t3) && k6.kept && k6.inEx && k6.shown && !k6.before.r1 && k6.before.r2 && k6.after.r1 && !k6.after.r2 && k6.n === 50 && k6.needs && k6.selBy === "swap", JSON.stringify(k6));
  await page.evaluate(() => { S.stage = "extraktion"; render(); }); await page.locator("#core-count").locator("xpath=ancestor::section[1]").screenshot({ path: path.join(OUT, "shots", "25-kernquellen.png") });
  /* 2.4 scoping review with 150 studies */
  const pidSc = await coreSeed(150, { type: "scoping", question: "Wie wird kognitiver Abbau bei Menschen mit intellektueller Beeinträchtigung erfasst?", words: 6000, lang: "de" });
  const k7 = await page.evaluate(() => {
    const lv = ["cohort", "rct", "qual", "cross", "case"];
    for (const [i, r] of included().entries()) { r.extraction = { design: r.screen.design, evidence_level: lv[i % 5], rigour: 1 + (i % 5), sample: "N = " + (20 + i) + " adults", setting: ["community", "residential care", "clinic"][i % 3], population_detail: ["adults with Down syndrome", "adults with intellectual disability"][i % 2], intervention_or_concept: ["cognitive screening", "informant rating", "neuropsychological testing"][i % 3], main_findings: "Finding " + (i + 1) + ".", at: nowISO() }; r.evidence = [{ claim: "c", quote: "The main finding of study " + (i + 1) + " was a moderate association with cognitive decline", vstatus: "exact", location: "Abstract" }]; }
    const changed = syncCore(); S.stage = "extraktion"; render();
    const agg = (document.querySelector("#core-agg") || {}).textContent || "";
    const pr = synthesisPrompt(S.project, included(), {});
    const exM = pr.match(/EXAMPLE STUDIES \((\d+) typical studies of the (\d+) included/); const exStart = pr.indexOf("EXAMPLE STUDIES ("); const exEnd = pr.indexOf("CITING GROUPS:");
    const exKeys = new Set([...pr.slice(exStart, exEnd).matchAll(/^\[(R\d+)\] /gm)].map((m) => m[1]));
    return { inc: included().length, allCore: included().every(isCore), changed, agg: /höchstens 40 typische Beispielstudien/.test(agg) && /unbegrenzt/.test(agg), freq: /FREQUENCIES ACROSS ALL 150 INCLUDED STUDIES/.test(pr), groups: /CITING GROUPS:/.test(pr), ex: exM ? Number(exM[1]) : -1, of: exM ? Number(exM[2]) : -1, exKeys: exKeys.size, len: pr.length, noSupp: !/SUPPLEMENTARY SOURCES/.test(pr) };
  });
  ok("K Kernquellen", "Scoping Review mit 150 Studien: kein Ausschluss; die Synthese erhält Häufigkeiten je Kategorie und höchstens 40 Beispielstudien, Hinweis in einem Satz", k7.inc === 150 && k7.allCore && !k7.changed && k7.agg && k7.freq && k7.groups && k7.ex > 0 && k7.ex <= 40 && k7.exKeys === k7.ex && k7.of === 150 && k7.len < 250000 && k7.noSupp, JSON.stringify(k7));
  /* 2.7 project of an earlier version */
  const k8 = await page.evaluate(async () => {
    const id = "p_legacy24core";
    const p = { id, title: "Projekt aus Version 2.4", type: "narrative", question: "Alte Frage?", lang: "de", journal: "", guidelines: "", words: 6000, pages: 4, absWords: 250, createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z", mode: "academic", schemaVersion: 3, glossary: [],
      stages: { konzept: "approved", suche: "approved", screening: "approved" }, nextKey: 61, dupesRemoved: 0, searchRuns: [], outline: [], ms: { title: "", abstract: "", keywords: "" }, konzept: { refined_question: "Alte Frage?", framework: "PEO", elements: [], objectives: [], inclusion: ["x"], exclusion: [], notes_de: "" },
      synthesis: null, keyFindings: [], visuals: [], modelArticles: { items: [], structure: null, summary: "" }, strategy: { blocks: [], date_from: "", date_to: "", rationale_de: "", useOpenalex: true, openalexMax: 200, humans: true, langs: ["english"], maxRecords: 100, autoCalibrate: true, calibration: [] }, checkpoints: "key", budget: 0, usage: { input: 0, output: 0, cost: 0, calls: 0 } };
    await Store.save(P.project(id), p);
    for (let i = 1; i <= 60; i++) await Store.save(P.record(id, "R" + i), { key: "R" + i, title: "Alte Studie " + i, year: "2015", authors: [{ last: "Alt" + i, fore: "A", initials: "" }], abstract: "Alter Befund " + i + ".", sources: ["PubMed"], screen: { decision: i <= 58 ? "include" : "exclude", relevance: 3, by: "ai", ai: i <= 58 ? "include" : "exclude" } });
    await loadProjects(); await openProject(id); S.stage = "screening"; render();
    const inc = included();
    return { inc: inc.length, allCoreFlag: inc.every((r) => r.core === true), allCore: inc.every(isCore), active: S.project.coreActive, limited: coreLimited(S.project), excl: S.records.filter((r) => r.screen.decision === "exclude").length, btn: !!document.querySelector("#core-activate"), needs: inc.filter(needsExtraction).length };
  });
  ok("K Kernquellen", "Ein altes Projekt öffnet mit allen eingeschlossenen Quellen als Kern; nichts wird nachträglich ausgeschlossen, die Begrenzung lässt sich aktivieren", k8.inc === 58 && k8.allCoreFlag && k8.allCore && k8.active === false && !k8.limited && k8.excl === 2 && k8.btn && k8.needs === 58, JSON.stringify(k8));
  const k9 = await page.evaluate(() => { activateCore(); const inc = included(); return { core: inc.filter(isCore).length, supp: inc.filter((r) => !isCore(r)).length, inc: inc.length, active: S.project.coreActive }; });
  ok("K Kernquellen", "Altes Projekt: nach „Begrenzung aktivieren“ 50 Kern und 8 Ergänzung, kein Ausschluss", k9.core === 50 && k9.supp === 8 && k9.inc === 58 && k9.active === true, JSON.stringify(k9));
  /* 2.6 references: guideline limit, counter, reviewer check */
  const k10 = await page.evaluate(async (pid) => {
    await openProject(pid); const p = S.project;
    const det = { en: refLimitFromGuidelines("Manuscripts should not exceed 4,000 words. Please include no more than 50 references and up to 5 tables."), de: refLimitFromGuidelines("Das Literaturverzeichnis umfasst höchstens 40 Literaturangaben."), list: refLimitFromGuidelines("Reference list: limited to 35."), none: refLimitFromGuidelines("Abstracts of up to 250 words. Up to 6 figures.") };
    const def = refTargetOf(p);
    p.guidelines = "Original articles: up to 6,000 words. Please include no more than 50 references.";
    const g = refTargetOf(p);
    const keys = included().slice(0, 60).map((r) => r.key);
    p.outline = [{ id: "s_k1", heading: "Einleitung", level: 2, purpose_de: "x", target_words: 300, keys: [] }];
    S.sections.s_k1 = { text: "Erster Absatz " + keys.map((k) => "[@" + k + "]").join(" ") + "." };
    S.stage = "manuskript"; render();
    const chipT = (document.querySelector("#ref-count") || {}).textContent || ""; const over = !!document.querySelector("#ref-over");
    const pc = promptReviewGlobal(p, "C", "submission"); const pa = promptReviewGlobal(p, "A", "submission"); const px = promptReviewer(p, "X", "single");
    p.guidelines = ""; S.sections.s_k1.text = "Kurzer Absatz [@R1]."; render(); const chip2 = (document.querySelector("#ref-count") || {}).textContent || "";
    return { det, def, g, chipT, over, c: /REFERENCE LIMIT CHECK: The manuscript cites 60 distinct sources; the author guidelines allow at most 50/.test(pc), a: /REFERENCE LIMIT CHECK/.test(pa), x: /REFERENCE LIMIT CHECK/.test(px), chip2 };
  }, pidK);
  ok("K Literatur", "Die Grenze „no more than 50 references“ aus den Autorenrichtlinien wird erkannt und hat Vorrang vor dem Richtwert", k10.det.en === 50 && k10.det.de === 40 && k10.det.list === 35 && k10.det.none === 0 && k10.def.n === 80 && k10.def.src === "type" && k10.g.n === 50 && k10.g.src === "guidelines", JSON.stringify({ det: k10.det, def: k10.def, g: k10.g }));
  ok("K Literatur", "Manuskript: „zitierte Quellen 60 von höchstens 50“ mit Hinweis; der Gesamtdurchgang prüft die Überschreitung (eine Rolle)", /zitierte Quellen 60 von höchstens 50/.test(k10.chipT) && k10.over && k10.c && !k10.a && k10.x && /zitierte Quellen 1 von Richtwert 80/.test(k10.chip2), JSON.stringify({ chip: k10.chipT, over: k10.over, c: k10.c, a: k10.a, x: k10.x, chip2: k10.chip2 }));
  const k11 = await page.evaluate(() => { openSettings(); const rows = document.querySelectorAll("[id^='cd-max-']").length === Object.keys(CORE_DEFAULTS).filter((t) => TYPES[t]).length; const ok1 = !!document.querySelector("#cd-max-narrative") && !!document.querySelector("#cd-ref-commentary");
    S.settings.coreDefaults = { narrative: { maxCore: 45 } }; const v = maxCoreOf({ type: "narrative" }); const v2 = maxCoreOf({ type: "narrative", maxCore: 20 }); S.settings.coreDefaults = {}; S.view = "project"; S.stage = "konzept"; render();
    return { rows, ok1, v, v2, konzept: !!document.querySelector("#k-maxcore") && !!document.querySelector("#k-reftarget") }; });
  ok("K Kernquellen", "Höchstzahl und Richtwert in Konzept und Einstellungen editierbar; Projektwert vor Einstellung vor Typvorgabe", k11.rows && k11.ok1 && k11.v === 45 && k11.v2 === 20 && k11.konzept, JSON.stringify(k11));
  /* ===================== v2.5 Part 3: structure, opening and conclusion ===================== */
  const synP3 = state.calls.find((c) => c.kind === "synthesis").prompt;
  const bOut = await page.evaluate(async (pid) => { await openProject(pid); return S.project.outline.map((s) => ({ h: s.heading, role: s.role, owns: s.owns || [] })); }, pidB);
  ok("L Struktur", "Synthese-Schema enthält role und owns; Einleitung und Fazit tragen die konventionelle Überschrift, die übrigen bleiben inhaltsbezogen", /"role": string, "owns": \[string\]/.test(synP3) && /lead_in/.test(synP3) && /The first section has the role "opening" and the heading "Introduction"/.test(synP3) && /The last section has the role "conclusion" and the heading "Conclusions"/.test(synP3)
    && bOut[0].h === "Introduction" && bOut[0].role === "opening" && bOut[bOut.length - 1].h === "Conclusions" && bOut[bOut.length - 1].role === "conclusion" && bOut[1].h === "Why underrepresentation matters now" && bOut[0].owns.includes("thesis"), JSON.stringify({ bOut }));
  const l1 = await page.evaluate(async () => {
    const id = "p_legacy24roles";
    const p = { id, title: "Gliederung aus Version 2.4", type: "narrative", question: "Alte Frage?", lang: "de", journal: "", guidelines: "", words: 4000, pages: 4, absWords: 250, createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z", mode: "academic", schemaVersion: 3, glossary: [],
      stages: { konzept: "approved" }, nextKey: 1, dupesRemoved: 0, searchRuns: [], ms: { title: "", abstract: "", keywords: "" }, konzept: null, synthesis: null, keyFindings: [], visuals: [], modelArticles: { items: [], structure: null, summary: "" }, strategy: { blocks: [], maxRecords: 100 }, checkpoints: "key", budget: 0, usage: { input: 0, output: 0, cost: 0, calls: 0 },
      outline: [{ id: "s_a", heading: "Warum Ausschluss die Vorhersage verzerrt", level: 1, target_words: 500, keys: [] }, { id: "s_b", heading: "Methodik der Literaturauswahl", level: 1, target_words: 400, keys: [] }, { id: "s_c", heading: "Befunde im Überblick", level: 1, target_words: 300, keys: [] }, { id: "s_d", heading: "Kohorten", level: 2, target_words: 900, keys: [] }, { id: "s_e", heading: "Messinstrumente", level: 2, target_words: 900, keys: [] }, { id: "s_f", heading: "Was jetzt zu tun ist", level: 1, target_words: 400, keys: [] }] };
    await Store.save(P.project(id), p); await loadProjects(); await openProject(id);
    return S.project.outline.map((s) => s.heading + "|" + s.role + "|" + s.target_words);
  });
  ok("L Struktur", "Altes Projekt erhält die Rollen per Fallback (erster Abschnitt Einleitung, letzter Fazit, Ebene 1 mit Unterabschnitten Überleitung, Methodik über die Überschrift); Überschriften und Wortziele bleiben unverändert",
    JSON.stringify(l1) === JSON.stringify(["Warum Ausschluss die Vorhersage verzerrt|opening|500", "Methodik der Literaturauswahl|methods|400", "Befunde im Überblick|lead_in|300", "Kohorten|body|900", "Messinstrumente|body|900", "Was jetzt zu tun ist|conclusion|400"]), JSON.stringify(l1));
  /* dedicated outline in the project with 120 sources: writing order, role prompts, conclusion sources, methods via role */
  const l2pre = await page.evaluate(async (pid) => {
    await openProject(pid); const p = S.project; p.describeWorkflow = false;
    p.synthesis = { themes: [], contradictions: [], gaps: [], argument: { established: [{ text: "Ausschluss ist dokumentiert", keys: ["R1"] }], problem: "Validität unklar", question: "Wie wirkt der Ausschluss?", thesis: "Der Ausschluss begrenzt die Validität.", support: [{ text: "Schlechte Kalibrierung", keys: ["R2"] }], counter: [{ text: "Messprobleme", keys: ["R3"] }], contribution: "Verknüpfung beider Stränge", implications: "Einschluss und Validierung", limitations: "Wenige Studien" } };
    p.outline = [{ id: "s_o", heading: "Einleitung", level: 1, target_words: 600, keys: [], role: "opening", fn: "f1" }, { id: "s_l", heading: "Zwei Befundlinien", level: 1, target_words: 60, keys: [], role: "lead_in", fn: "f2" }, { id: "s_b1", heading: "Kalibrierung in Kohorten", level: 2, target_words: 1500, keys: ["R1", "R2"], role: "body", fn: "f3" },
      { id: "s_b2", heading: "Messinvarianz der Instrumente", level: 2, target_words: 1500, keys: ["R3", "R4"], role: "body", fn: "f4" }, { id: "s_m", heading: "Wie die Belege zusammenkamen", level: 1, target_words: 600, keys: [], role: "methods", fn: "f5" }, { id: "s_d", heading: "Was die Befunde bedeuten", level: 1, target_words: 1440, keys: ["R5"], role: "discussion", fn: "f6" }, { id: "s_c", heading: "Fazit", level: 1, target_words: 300, keys: ["R9"], role: "conclusion", fn: "f7" }];
    for (const s of p.outline) delete S.sections[s.id];
    const tot0 = p.outline.reduce((a, s) => a + s.target_words, 0); rebalanceMethods(p); const tot1 = p.outline.reduce((a, s) => a + s.target_words, 0);
    const vf = validateOutline(p).map((x) => x.code);
    return { tot0, tot1, m: p.outline.find((s) => s.id === "s_m").target_words, full: p.outline.find((s) => s.id === "s_m").fullTarget, vf };
  }, pidK);
  const lc0 = state.calls.length;
  await page.evaluate(() => run("Manuskript schreiben", writeAllCore, { kind: "writeAll" })); await idle();
  const wcalls = state.calls.slice(lc0).filter((c) => c.kind === "write");
  const order = wcalls.map((c) => c.sec);
  const prOf = (hd) => (wcalls.find((c) => c.sec === hd) || {}).prompt || "";
  const pO = prOf("Einleitung"), pC = prOf("Fazit"), pB1 = prOf("Kalibrierung in Kohorten"), pB2 = prOf("Messinvarianz der Instrumente"), pM = prOf("Wie die Belege zusammenkamen");
  const CONNECT = "The first paragraph connects to the end of the preceding section.", HANDOVER = "The last paragraph ends where the following section can begin, without announcing that section.";
  ok("L Struktur", "writeAllCore schreibt Hauptteil und Methodik, dann Diskussion, dann Fazit, dann Einleitung, zuletzt die Überleitung", JSON.stringify(order) === JSON.stringify(["Kalibrierung in Kohorten", "Messinvarianz der Instrumente", "Wie die Belege zusammenkamen", "Was die Befunde bedeuten", "Fazit", "Einleitung", "Zwei Befundlinien"]), JSON.stringify(order));
  ok("L Struktur", "Prompt der Einleitung enthält ROLE_RULES.opening und die Ausnahme der Anti-Floskel-Regel, nicht den Anschlusssatz; Prompt des Fazits enthält ROLE_RULES.conclusion, nicht den Überleitungssatz", /ROLE OF THIS SECTION: opening of the manuscript/.test(pO) && !pO.includes(CONNECT) && pO.includes(HANDOVER) && /Exceptions: the aim statement at the end of the opening section/.test(pO)
    && /ROLE OF THIS SECTION: conclusion of the manuscript/.test(pC) && !pC.includes(HANDOVER) && pC.includes(CONNECT) && /Exceptions: the aim statement/.test(pC) && !/ROLE OF THIS SECTION/.test(pB1) && !/Exceptions: the aim statement/.test(pB1) && !pB1.includes(CONNECT) && pB2.includes(CONNECT) && pB2.includes(HANDOVER),
    JSON.stringify({ o: [/opening of the manuscript/.test(pO), pO.includes(CONNECT), pO.includes(HANDOVER)], c: [/conclusion of the manuscript/.test(pC), pC.includes(HANDOVER), pC.includes(CONNECT)], b1: pB1.includes(CONNECT), b2: pB2.includes(CONNECT) }));
  const l2 = await page.evaluate(() => { const p = S.project; const ks = new Set(); for (const id of ["s_b1", "s_b2", "s_m", "s_d"]) keysInText(S.sections[id].text).forEach((k) => ks.add(k)); return { cited: [...ks] }; });
  const srcC = (pC.split("\nSOURCES:\n")[1] || "").split("\n\n").filter((b) => /^\[R\d+\] /.test(b) || /^SUPPLEMENTARY/.test(b)).join("\n\n");
  const keysC = [...new Set([...srcC.matchAll(/^\[(R\d+)\] /gm)].map((m) => m[1]))];
  ok("L Struktur", "Das Fazit erhält nur Keys, die die übrigen Abschnitte bereits zitieren, und die Regel gegen neue Quellen", keysC.length > 0 && keysC.every((k) => l2.cited.includes(k)) && /Cite only keys that the other sections already cite\. Introduce no new source and no new finding\./.test(pC) && !/Cite only keys that the other sections already cite/.test(pB1) && !/VERIFIED EVIDENCE FINDINGS FOR THIS SECTION/.test(pC), JSON.stringify({ keysC, cited: l2.cited }));
  ok("L Struktur", "Die Literaturbasis-Regel greift bei einem Methodenabschnitt mit inhaltsbezogener Überschrift und role „methods“; sein Wortziel sinkt auf 120, die Wörter gehen an den Hauptteil", /LITERATURE BASIS: Summarise how the literature was identified in at most three sentences/.test(pM) && !/LITERATURE BASIS/.test(pB1) && l2pre.m === 120 && l2pre.full === 600 && Math.abs(l2pre.tot1 - l2pre.tot0) <= 20, JSON.stringify(l2pre));
  ok("L Struktur", "Argumentationsplan verteilt: Einleitung trägt These und Problem, Hauptteil stützende und widersprechende Evidenz, der Rest als Kontext ohne Wiederholung", /YOUR CONTENT[^]*Zentrale These oder Zielsetzung: Der Ausschluss begrenzt[^]*CONTEXT, DO NOT RESTATE[^]*Stützende Evidenz/.test(pO) && /YOUR CONTENT \(the parts of the plan this section carries\):\nStützende Evidenz[^]*CONTEXT, DO NOT RESTATE[^]*Zentrale These/.test(pB1) && /Zentrale Forschungsfrage \(answer it\)/.test(pC) && /ALREADY WRITTEN SECTIONS \(topic sentence of each paragraph and, in full, the last paragraph/.test(pC) && /Last paragraph: /.test(pC));
  const l3 = await page.evaluate(() => {
    const p = S.project; const keep = p.outline;
    p.outline = [{ id: "v1", heading: "Einleitung", level: 1, target_words: 1500, role: "opening", fn: "a" }, { id: "v2", heading: "Hauptteil A", level: 1, target_words: 2500, role: "body", fn: "b" }, { id: "v3", heading: "Hauptteil B", level: 1, target_words: 2000, role: "body", fn: "b" }];
    const t = targetWords(p); const f1 = validateOutline(p).map((x) => x.code); const fixed = autoFixOutline(p).map((x) => x.code); const after = p.outline.map((s) => s.heading + "|" + s.role + "|" + s.target_words);
    p.outline = [{ id: "w1", heading: "Kohorten", level: 2, target_words: 300, role: "body" }, { id: "w2", heading: "Einleitung", level: 1, target_words: 300, role: "opening" }];
    const lv = validateOutline(p).map((x) => x.code);
    p.outline = keep;
    const types = ["narrative", "scoping", "metaresearch", "theoretical", "ch_intro", "ch_methods", "ch_discussion"].map((ty) => [ty, genreBlock({ type: ty }).length]);
    const fh = { en: frameHeading({ type: "narrative", lang: "en" }, "conclusion"), de: frameHeading({ type: "narrative", lang: "de" }, "conclusion") };
    S.settings.conclusionLabel = "Schlussfolgerungen"; fh.de2 = frameHeading({ type: "narrative", lang: "de" }, "conclusion"); S.settings.conclusionLabel = "Fazit";
    S.settings.commentaryFrame = false; fh.comm = frameHeading({ type: "commentary", lang: "de" }, "opening"); delete S.settings.commentaryFrame; fh.comm2 = frameHeading({ type: "commentary", lang: "de" }, "opening");
    fh.dfg = frameHeading({ type: "dfg", lang: "de" }, "opening");
    return { t, f1, fixed, after, lv, types, fh };
  });
  ok("L Struktur", "validateOutline meldet ein fehlendes Fazit, eine Einleitung mit 25 % Anteil, doppelte Funktionen und Ebene 2 ohne Ebene 1; die automatische Korrektur behebt Fazit und Anteile", l3.t === 6000 && ["opening_share", "conclusion_missing", "fn_dup"].every((c) => l3.f1.includes(c)) && JSON.stringify(l3.fixed) === JSON.stringify(["fn_dup"]) && /^Einleitung\|opening\|900$/.test(l3.after[0]) && /^Fazit\|conclusion\|180$/.test(l3.after[l3.after.length - 1]) && l3.lv.includes("level") && l3.lv.includes("opening_pos"), JSON.stringify(l3));
  ok("L Struktur", "genreBlock liefert für narrative, scoping, metaresearch, theoretical, ch_intro, ch_methods und ch_discussion Text; Schlussüberschrift wählbar, für Commentary abschaltbar", l3.types.every(([, n]) => n > 200) && l3.fh.en === "Conclusions" && l3.fh.de === "Fazit" && l3.fh.de2 === "Schlussfolgerungen" && l3.fh.comm === "" && l3.fh.comm2 === "Einleitung" && l3.fh.dfg === "", JSON.stringify({ types: l3.types, fh: l3.fh }));
  /* outline panel and the warning before writing */
  const l4 = await page.evaluate(async () => {
    const p = S.project; Object.assign(p.stages, { konzept: "approved", suche: "approved", screening: "approved", extraktion: "approved", evidenz: "approved" });
    S.stage = "synthese"; render();
    const ui = { role: !!document.querySelector("#ol-r-s_o"), ho: !!document.querySelector("#ol-ho-s_b1"), check: !!document.querySelector("#ol-check") };
    p.outline.find((s) => s.id === "s_o").target_words = 2000; render(); ui.check2 = !!document.querySelector("#ol-check") && !!document.querySelector("#ol-fix");
    const sel = document.querySelector("#ol-r-s_d"); sel.value = "conclusion"; sel.dispatchEvent(new Event("change")); ui.renamed = p.outline.find((s) => s.id === "s_d").heading; sel.value; const s2 = document.querySelector("#ol-r-s_d"); s2.value = "discussion"; s2.dispatchEvent(new Event("change")); p.outline.find((s) => s.id === "s_d").heading = "Was die Befunde bedeuten";
    const cb = document.querySelector("#ol-ho-s_l"); cb.checked = true; cb.dispatchEvent(new Event("change")); ui.headingOnly = p.outline.find((s) => s.id === "s_l").headingOnly === true; p.outline.find((s) => s.id === "s_l").headingOnly = false;
    for (const s of p.outline) S.sections[s.id] && (S.sections[s.id].text = ""); const busy0 = !!S.busy;
    doWriteAll(); ui.modal = !!document.querySelector("#wa-anyway") && !S.busy;
    document.querySelector("#wa-fix").click(); ui.fixedShare = p.outline.find((s) => s.id === "s_o").target_words; ui.after = validateOutline(p).map((x) => x.code);
    return ui;
  });
  ok("L Struktur", "Gliederung: Rolle und „nur Überschrift“ je Abschnitt, Befunde als Warnchip mit automatischer Korrektur; „Manuskript schreiben“ warnt vor dem Start", l4.role && l4.ho && !l4.check && l4.check2 && l4.renamed === "Fazit" && l4.headingOnly && l4.modal && l4.fixedShare <= 900 && !l4.after.includes("opening_share"), JSON.stringify(l4));
  /* transitions after a revision */
  const l5 = await page.evaluate(async () => {
    const p = S.project; const ids = ["s_o", "s_l", "s_b1", "s_b2", "s_m", "s_d", "s_c"];
    for (const id of ids) if (!(S.sections[id] && S.sections[id].text)) setSectionText(id, "Erster Absatz zu " + id + " [@R1].\n\nZweiter Absatz zu " + id + " mit einer Aussage [@R2].\n\nLetzter Absatz zu " + id + " [@R3].", "Test");
    const sec = p.outline.find((s) => s.id === "s_b1");
    await reviseCore(sec, "Ersten und letzten Absatz präzisieren.", new AbortController().signal, () => {}, "überarbeitet");
    const t = { prev: (S.sections.s_l.transition || {}).side, next: (S.sections.s_b2.transition || {}).side, other: !!S.sections.s_m.transition };
    S.stage = "manuskript"; Object.assign(p.stages, { synthese: "approved" }); render(); t.btn = !!document.querySelector("#tr-s_b2") && !!document.querySelector("#tr-s_l");
    const before = S.sections.s_b2.text; const paras0 = before.split(/\n\s*\n/);
    document.querySelector("#tr-s_b2").click(); await new Promise((r) => setTimeout(r, 100));
    return Object.assign(t, { paras0 });
  });
  await idle();
  const l5b = await page.evaluate(() => { const a = S.sections.s_b2.text.split(/\n\s*\n/); return { paras: a, tr: !!S.sections.s_b2.transition, hist: (S.sections.s_b2.history || [])[0] && S.sections.s_b2.history[0].note }; });
  const revT = state.calls.filter((c) => c.kind === "revise").pop().prompt;
  ok("L Struktur", "Nach einer Revision, die ersten und letzten Absatz ändert, erhalten beide Nachbarn den Hinweis „Übergang prüfen“; der Tipp passt nur den betroffenen Absatz an", l5.prev === "end" && l5.next === "start" && !l5.other && l5.btn && !l5b.tr && l5b.paras.length === l5.paras0.length && l5b.paras[0] !== l5.paras0[0] && l5b.paras.slice(1).join("|") === l5.paras0.slice(1).join("|") && /now ends differently\. Adjust this paragraph, the first paragraph of the section/.test(revT) && l5b.hist === "vor Übergangsanpassung",
    JSON.stringify({ l5: { prev: l5.prev, next: l5.next, other: l5.other, btn: l5.btn }, tr: l5b.tr, n: [l5.paras0.length, l5b.paras.length], hist: l5b.hist }));
  /* model articles: opening and conclusion moves only for these roles */
  const l6 = await page.evaluate(() => {
    const p = S.project; const ma = p.modelArticles || (p.modelArticles = { items: [] }); ma.introMoves = "establish relevance with a key finding → narrow to the gap → state the aim; 4 paragraphs; last paragraph: states the aim"; ma.conclusionMoves = "answer the question → condense two findings → consequences; 3 paragraphs";
    const so = p.outline.find((s) => s.id === "s_o"), sc = p.outline.find((s) => s.id === "s_c"), sb = p.outline.find((s) => s.id === "s_b1");
    const o = promptWrite(p, so, buildWriteContext(so)), c = promptWrite(p, sc, buildWriteContext(sc)), b = promptWrite(p, sb, buildWriteContext(sb));
    const an = promptModelAnalysis(p, { captions: [] }, "text"); const stp = promptStructure(p, [{ title: "M", words: 5000, headings: ["Introduction"], analysis: { sections: [], introMoves: "x → y", conclusionMoves: "z" } }]);
    delete ma.introMoves; delete ma.conclusionMoves;
    return { o: /ORIENTATION FOR THE OPENING FROM MODEL ARTICLES[^]*state the aim/.test(o), c: /ORIENTATION FOR THE CONCLUSION FROM MODEL ARTICLES/.test(c), b: /ORIENTATION FOR THE (OPENING|CONCLUSION)/.test(b), an: /"intro_moves": \{"moves": \[string\], "paragraphs": number, "last_paragraph": string\}/.test(an) && /conclusion_moves/.test(an), st: /"intro_moves": string/.test(stp) && /Opening moves: x → y/.test(stp) };
  });
  ok("L Struktur", "Vorbildartikel: Züge von Einleitung und Fazit werden ausgewertet, verallgemeinert und nur an diese beiden Rollen gegeben", l6.o && l6.c && !l6.b && l6.an && l6.st, JSON.stringify(l6));
  /* ===================== v2.5 Part 4: framing check and quality measurement ===================== */
  const afterL = state.calls.slice(lc0); const fIdx = afterL.findIndex((c) => c.kind === "framing"); const wIdx = afterL.findIndex((c) => c.kind === "write" && c.sec === "Zwei Befundlinien");
  const frReq = state.requests.find((r) => r.kind === "framing"); const frP = fIdx >= 0 ? afterL[fIdx].prompt : "";
  const m0 = await page.evaluate(() => ({ b1: (S.sections.s_b1.text.split(/\n\s*\n/)[0] || "").slice(0, 80) }));
  ok("M Rahmung", "Nach „Manuskript schreiben“ läuft die Klammerprüfung (Profil framing: 1500 sichtbare Tokens, Denkstufe niedrig) mit Einleitung, Fazit und Gliederung, ohne den Text des Hauptteils", fIdx > wIdx && wIdx >= 0 && frReq && frReq.max_tokens === 4000 && frReq.effort === "low"
    && /OPENING SECTION "Einleitung"/.test(frP) && /CONCLUDING SECTION "Fazit"/.test(frP) && /OUTLINE OF THE MANUSCRIPT/.test(frP) && /RUBRIC \(0 = missing, 1 = partly met, 2 = met\):\n1\. Opening: Justifies the relevance/.test(frP) && !frP.includes(m0.b1), JSON.stringify({ fIdx, wIdx, max: frReq && frReq.max_tokens, effort: frReq && frReq.effort }));
  /* simulated answer: the conclusion does not answer the question */
  state.framingNo = true;
  await page.evaluate(() => { S.view = "project"; S.stage = "manuskript"; render(); document.querySelector("#fr-check").click(); }); await idle();
  const m1 = await page.evaluate(() => { const f = S.project.framing; const note = (document.querySelector("#fr-note") || {}).textContent || "";
    return { match: f.match, n: f.instructions.length, sec: f.instructions.map((x) => x.section), score: f.score, pv: f.promptVersion, txt: /Das Fazit beantwortet die Frage der Einleitung nicht/.test(note) && /Anweisungen/.test(note) && /Rubrik 13 von 20 Punkten/.test(note), revise: !!document.querySelector("#fr-revise"), todo: framingTodo(S.project).filter((x) => !x.keys).map((x) => x.sec.heading) }; });
  ok("M Rahmung", "checkFraming erkennt bei simulierter Antwort ein Fazit, das die Frage nicht beantwortet, und erzeugt Anweisungen; Hinweis mit „Rahmung überarbeiten“ in der Etappe Manuskript", m1.match === "no" && m1.n === 2 && m1.sec.every((x) => x === "Fazit") && m1.score === 13 && m1.pv === "2.6.0" && m1.txt && m1.revise && m1.todo.length === 2 && m1.todo.every((x) => x === "Fazit"), JSON.stringify(m1));
  await page.locator("#fr-note").locator("xpath=ancestor::section[1]").screenshot({ path: path.join(OUT, "shots", "26-rahmung.png") });
  /* "Rahmung überarbeiten": instructions through reviseCore, then a new check */
  state.framingNo = false; const mc1 = state.calls.length;
  await page.evaluate(() => document.querySelector("#fr-revise").click()); await idle();
  const m3calls = state.calls.slice(mc1).map((c) => [c.kind, c.sec]); const revP = (state.calls.slice(mc1).find((c) => c.kind === "revise") || {}).prompt || "";
  const m3 = await page.evaluate(() => ({ match: S.project.framing.match, pv: S.sections.s_c.promptVersion, hist: ((S.sections.s_c.history || [])[0] || {}).pv, note: S.sections.s_c.note, todoN: framingTodo(S.project).filter((x) => !x.keys).length }));
  ok("M Rahmung", "„Rahmung überarbeiten“ setzt die Anweisungen über reviseCore im Fazit um und prüft danach erneut", m3calls.length >= 2 && m3calls[0][0] === "revise" && m3calls[0][1] === "Fazit" && /Beantworte im ersten Satz die Frage der Einleitung/.test(revP) && /Streiche die neue Empfehlung/.test(revP) && m3calls[m3calls.length - 1][0] === "framing" && !m3calls.some((c) => c[0] === "revise" && c[1] !== "Fazit") && m3.match === "yes" && /Rahmung überarbeitet/.test(m3.note) && m3.todoN === 0, JSON.stringify({ m3calls, m3 }));
  /* abstract: hint while the check is missing or outdated; question and answer go into the prompt */
  const m7 = await page.evaluate(() => {
    const p = S.project; S.stage = "manuskript"; render(); const fresh = !document.querySelector("#abs-frame"); const pa = promptAbstract(p, msPlainText(false));
    const sb = S.sections.s_b2; const keepB = sb.text; sb.text = keepB + " Ergänzung."; render(); const hint = /seit der Klammerprüfung geändert/.test((document.querySelector("#abs-frame") || {}).textContent || ""); const btnTitle = (document.querySelector("#ms-abs-btn") || {}).title || "";
    const pa2 = promptAbstract(p, msPlainText(false));
    const sc = S.sections.s_c; const keepC = sc.text; sc.text = keepC + " Ergänzung im Fazit."; const pa3 = promptAbstract(p, msPlainText(false)); sc.text = keepC; sb.text = keepB;
    const keepF = p.framing; p.framing = null; render(); const none = /noch nicht gelaufen/.test((document.querySelector("#abs-frame") || {}).textContent || ""); p.framing = keepF; render(); const gone = !document.querySelector("#abs-frame");
    return { fresh, q: /FRAME OF THE MANUSCRIPT \(from the framing check\): The opening states the aim or question as: "Begrenzt der Ausschluss/.test(pa) && /The conclusion answers it with: "Der Ausschluss begrenzt/.test(pa), hint, btnTitle, body: /from the framing check/.test(pa2), fallback: /FRAME OF THE MANUSCRIPT: Last paragraph of the opening/.test(pa3), none, gone };
  });
  ok("M Rahmung", "Abstract: Hinweis, solange die Klammerprüfung fehlt oder das Manuskript sich seither geändert hat; promptAbstract erhält Frage der Einleitung und Antwort des Fazits", m7.fresh && m7.q && m7.hint && /nicht mehr aktuell/.test(m7.btnTitle) && m7.body && m7.fallback && m7.none && m7.gone, JSON.stringify(m7));
  /* key cited only in the conclusion, recognised without a model call */
  const mc2 = state.calls.length;
  const m2 = await page.evaluate(() => {
    const p = S.project; const used = new Set(); for (const x of p.outline) keysInText(secText(x)).forEach((k) => used.add(k)); const base = conclusionOnlyKeys(p);
    const k = S.records.map((r) => r.key).find((x) => !used.has(x)); const sc = S.sections.s_c; const keep = sc.text; sc.text = keep + " Ein weiterer Hinweis [@" + k + "].";
    const only = conclusionOnlyKeys(p); render(); const el = document.querySelector("#fr-keys"); const todo = framingTodo(p); const btn = !!document.querySelector("#fr-revise");
    sc.text = keep; render();
    return { k, base, only: only.filter((x) => !base.includes(x)), shown: !!el && el.textContent.includes(k), todo: todo.map((x) => [x.sec.heading, (x.keys || []).join()]), btn };
  });
  ok("M Rahmung", "Ein Key, der nur im Fazit vorkommt, wird ohne Modellaufruf erkannt, als Hinweis gezeigt und in „Rahmung überarbeiten“ aufgenommen", m2.only.length === 1 && m2.only[0] === m2.k && m2.shown && m2.btn && m2.todo.some((x) => x[0] === "Fazit" && x[1] === m2.k) && state.calls.length === mc2, JSON.stringify(m2));
  /* global pass: structure and framing focus for C and X */
  const m4 = await page.evaluate(() => { const p = S.project; const c = promptReviewGlobal(p, "C", "submission"), x = promptReviewGlobal(p, "X", "single"), a = promptReviewGlobal(p, "A", "submission");
    return { c: /STRUCTURE AND FRAMING FOCUS/.test(c) && /10\. Conclusion: Ends with a sentence that names the significance/.test(c), x: /STRUCTURE AND FRAMING FOCUS/.test(x) && /4\. Opening: States the aim/.test(x), a: /STRUCTURE AND FRAMING FOCUS/.test(a), dfg: /no opening and no conclusion of its own/.test(reviewExtraGlobal(Object.assign({}, p, { type: "dfg" }), "C", "submission")), disc: /RUBRIC FOR THE CONCLUSION/.test(reviewExtraGlobal(Object.assign({}, p, { type: "ch_discussion" }), "X", "single")) }; });
  ok("M Rahmung", "Gesamtdurchgang: Gutachter C und X erhalten den Fokus Aufbau und Rahmung mit FRAMING_RUBRIC, Gutachter A nicht; ohne eigene Rahmung nur Überschriften, Proportionen und Übergänge", m4.c && m4.x && !m4.a && m4.dfg && m4.disc, JSON.stringify(m4));
  /* quality check with the rubric: score, date, project and prompt version; preferred with the second model */
  const m5 = await page.evaluate(() => { S.settings.modelSecond = "claude-sonnet-5-5"; S.settings.qualityRuns = []; openSettings(); const b = document.querySelector("#qc-run"); const dis = !b || b.disabled; if (b) b.click(); return { dis }; });
  await idle();
  const m5b = await page.evaluate(() => { const r = (S.settings.qualityRuns || [])[0] || {}; render(); const rows = document.querySelectorAll("#qc-table tbody tr").length; const csv = qualityCsv(); S.settings.modelSecond = ""; S.view = "project"; render();
    return { score: r.score, max: r.max, pv: r.promptVersion, pid: r.projectId === S.project.id, at: !!r.at, items: (r.items || []).length, rows, head: csv.split("\r\n")[0], row: csv.split("\r\n")[1] }; });
  const qReq = state.requests.filter((r) => r.kind === "quality").pop();
  ok("M Rahmung", "Qualitätsprüfung unter Einstellungen › Erweitert speichert Punktwert (FRAMING_RUBRIC), Datum, Projekt und PROMPT_VERSION; Zweitmodell bevorzugt; Tabelle und CSV-Export", !m5.dis && m5b.score === 17 && m5b.max === 20 && m5b.items === 10 && m5b.pv === "2.6.0" && m5b.pid && m5b.at && qReq && qReq.model === "claude-sonnet-5-5" && m5b.rows === 1 && /Prompt-Version/.test(m5b.head) && /;17;20;/.test(m5b.row) && /;2\.6\.0;/.test(m5b.row), JSON.stringify({ m5, m5b, model: qReq && qReq.model }));
  /* prompt version with every written or revised section and in the AI log */
  const m6 = await page.evaluate(async () => {
    const logs = await loadAiLogs(S.project.id); const au = buildAudit(logs);
    const secPv = ["s_b1", "s_d", "s_c", "s_o"].map((id) => S.sections[id].promptVersion);
    await openProject("p_legacy24roles"); const legacy = S.project.framing;
    return { secPv, logs: logs.length, allPv: logs.every((l) => l.promptVersion === "2.6.0"), audit: au.aiCalls.every((c) => c.promptVersion === "2.6.0") && au.sections["Fazit"].promptVersion === "2.6.0", legacy };
  });
  ok("M Rahmung", "PROMPT_VERSION (seit 2.6: 2.6.0) wird mit jedem geschriebenen oder revidierten Abschnitt und im KI-Protokoll gespeichert; altes Projekt öffnet ohne Klammerprüfung", m6.secPv.every((x) => x === "2.6.0") && m6.logs > 10 && m6.allPv && m6.audit && m6.legacy === null && m3.hist === "2.6.0" && m3.pv === "2.6.0", JSON.stringify(Object.assign({}, m6, { hist: m3.hist })));
  /* ===================== v2.5 Part 5: offline self-test ===================== */
  const nc0 = state.calls.length;
  const n1 = await page.evaluate(() => { const pid = S.project.id, nr = S.records.length; const r = selfTestOffline(); const names = ["Rollen-Fallback für Gliederungen", "Rollen-Fallback: DFG", "Gliederungsprüfung", "Kernquellen: Auswahl", "Gutachterteile"];
    return { n: r.length, bad: r.filter((x) => !x.ok).map((x) => x.name + ": " + x.detail), found: names.map((n) => r.some((x) => x.name.startsWith(n) && x.ok)), same: S.project.id === pid && S.records.length === nr && !S.records.some((x) => x.key === "T1") }; });
  ok("N Selbsttest", "Offline-Selbsttest prüft zusätzlich Rollen-Fallback, validateOutline, Kernquellenauswahl und Zusammenführung der Gutachterteile, ohne API-Aufruf und ohne Projektdaten zu verändern", !n1.bad.length && n1.found.every(Boolean) && n1.same && state.calls.length === nc0, JSON.stringify(n1));
  /* ===================== v2.6 Part 1: calibrated review ===================== */
  const allRevPrompts = state.calls.filter((c) => c.kind === "reviewer" && c.prompt).map((c) => c.prompt);
  ok("O Gutachten", "Alle gesendeten Gutachterprompts enthalten REVIEW_PROTECT, eine Schwelle und den Satz zu leeren Ergebnissen; „h-index“ kommt nicht mehr vor", allRevPrompts.length > 10 && allRevPrompts.every((t) => t.includes("Do not ask to soften, hedge or qualify a claim") && /Raise an issue only if at least one of the following applies/.test(t) && t.includes("Returning no issues is a valid and expected answer for a sound section.") && !/h-index/i.test(t) && /You are an experienced and fair reviewer for/.test(t)), String(allRevPrompts.length));
  const o1 = await page.evaluate(async (pid) => {
    await openProject(pid); const p = S.project; const sec = reviewSections(p)[1]; const keep = p.reviewStrictness;
    const get = (lv) => { p.reviewStrictness = lv; return { s: promptReviewSection(p, "A", "scientific", sec), g: promptReviewGlobal(p, "B", "scientific"), w: promptReviewer(p, "X", "single"), o: promptReview(p, "MS", "") }; };
    delete p.reviewStrictness; const def = strictnessOf(p); const b = get("balanced"), st = get("strict"), le = get("lenient"); p.reviewStrictness = keep;
    const has = (t, k) => t.includes(REVIEW_THRESHOLD_ITEMS[k]);
    const prot = (t) => t.includes(REVIEW_PROTECT);
    return { def, b: { two: /At most 2 issues/.test(b.s), five: /At most 5 issues/.test(b.g), eight: /At most 8 issues/.test(b.w) && /At most 8 issues/.test(b.o), abcd: ["a", "b", "c", "d"].every((k) => has(b.s, k)) && !has(b.s, "e"), prot: [b.s, b.g, b.w, b.o].every(prot), noH: ![b.s, b.g, b.w, b.o].some((t) => /h-index/i.test(t)), noDemand: !/demanding reviewer/.test(b.s) },
      st: { three: /At most 3 issues/.test(st.s), e: has(st.s, "e") && has(st.o, "e"), demand: /Apply the standard of a demanding reviewer at a leading journal\./.test(st.s) },
      le: { ab: has(le.s, "a") && has(le.s, "b") && !has(le.s, "c") && !has(le.s, "d"), two: /At most 2 issues/.test(le.s) },
      focusA: /whether limitations that change the interpretation of the evidence are acknowledged/.test(REVIEWERS.A.focus(p)) && !/causal reasoning, limitations and/.test(REVIEWERS.A.focus(p)),
      scope: { draft: reviewScopeClause(Object.assign({}, p, { type: "narrative" }), "scientific"), sub: reviewScopeClause(Object.assign({}, p, { type: "scoping" }), "submission"), dev: reviewScopeClause(Object.assign({}, p, { type: "systematic", describeWorkflow: true }), "developmental") } };
  }, pidK);
  ok("O Gutachten", "Strenge „ausgewogen“ ist Standard (auch für alte Projekte): Schwelle (a) bis (d), REVIEW_PROTECT in Abschnitt, Gesamtdurchgang, Einzelaufruf und älterem Pfad; höchstens 2 / 5 / 8 Punkte", o1.def === "balanced" && Object.values(o1.b).every(Boolean), JSON.stringify(o1.b));
  ok("O Gutachten", "Strenge „streng“: höchstens 3 Punkte je Abschnitt, Schwelle mit (e), Maßstab einer führenden Zeitschrift; „wohlwollend“: nur (a) und (b)", Object.values(o1.st).every(Boolean) && Object.values(o1.le).every(Boolean), JSON.stringify({ st: o1.st, le: o1.le }));
  const absRule = "Never raise as an issue or as a limitation that sources were assessed from their abstracts or that full texts were unavailable.";
  ok("O Gutachten", "Gutachter A prüft Limitationen nur, soweit sie die Interpretation ändern; Abstract-Satz gilt in allen Modi; Scoping/systematisch: Datengrundlage gehört in die Methodik", o1.focusA && [o1.scope.draft, o1.scope.sub, o1.scope.dev].every((t) => t.includes(absRule)) && /belongs in the methods section/.test(o1.scope.sub) && /Methodological transparency is in scope/.test(o1.scope.sub) && /never ask to present it as a limitation/.test(o1.scope.sub) && /OUT OF SCOPE/.test(o1.scope.draft) && !/OUT OF SCOPE/.test(o1.scope.dev) && /belongs in the methods section/.test(o1.scope.dev) && !/belongs in the methods/.test(o1.scope.draft), JSON.stringify(o1.scope));
  /* section-wise run with a request to soften the thesis: empty section answers are complete results, the editor moves the request to do_not_change */
  state.softenPoint = true; let o2r = state.requests.length; const o2c = state.calls.length;
  await page.evaluate(() => { S.settings.reviewScope = "sections"; S.stage = "pruefung"; S.review.panel = null; render(); doReviewPanel("scientific", "sections"); }); await page.waitForTimeout(200); await idle();
  state.softenPoint = false;
  const o2 = await page.evaluate(() => { const P0 = S.review.panel; const ids = P0.partIds.filter((id) => id !== "global");
    const zero = Object.values(P0.reviewers).flatMap((g) => ids.map((id) => g.parts[id]).filter((x) => x && x.issues.length === 0));
    const soft = Object.values(P0.reviewers).flatMap((g) => g.issues).find((x) => /stärker einschränken/.test(x.issue_de));
    const d = soft && P0.editor.do_not_change.find((x) => x.ids.includes(soft.id)); const inPlan = soft ? P0.editor.plan.filter((x) => (x.from || []).includes(soft.id)) : [];
    return { strict: P0.strict, zero: zero.length, zeroDone: zero.every((x) => x.status === "done" && !x.code), complete: Object.values(P0.reviewers).every((g) => g.doneParts === g.totalParts && !g.partial && !g.failed), soft: soft && soft.id, dnc: d ? { reason: d.reason_de, guard: !!d.guard } : null, selected: inPlan.some((x) => x.selected), plan: P0.editor.plan.length, ui: (document.querySelector("#rv-strict") || {}).value || "", opts: [...document.querySelectorAll("#rv-strict option")].map((o) => o.textContent), chips: (document.querySelector("#rv-chips") || {}).textContent || "" }; });
  const edP = (state.calls.slice(o2c).find((c) => c.kind === "editor") || {}).prompt || "";
  ok("O Gutachten", "Abschnittsantworten mit 0 Punkten werden als gültige, vollständige Ergebnisse gespeichert (Status „fertig“, Gutachten vollständig)", o2.zero >= 4 && o2.zeroDone && o2.complete, JSON.stringify({ zero: o2.zero, zeroDone: o2.zeroDone, complete: o2.complete }));
  ok("O Gutachten", "Ein Punkt „Bitte stärker einschränken“ ohne Fehlaussage landet beim Herausgeber in do_not_change und ist nicht vorausgewählt", o2.soft && o2.dnc && !o2.dnc.guard && /Abschwächung/.test(o2.dnc.reason) && !o2.selected && /DO NOT CHANGE: Move the following comments/.test(edP) && /requests to soften, qualify or add caution to a claim without naming a concrete misstatement/.test(edP) && /demands for additional limitations/.test(edP) && /assessing sources from their abstracts/.test(edP) && /lengthen the manuscript without changing a conclusion/.test(edP) && /contradict the approved argument plan/.test(edP), JSON.stringify(o2));
  ok("O Gutachten", "Strenge ist im Begutachtungspanel sichtbar und wählbar (wohlwollend, ausgewogen, streng; Standard ausgewogen)", o2.strict === "balanced" && o2.ui === "balanced" && o2.opts.join("|") === "Strenge: wohlwollend|Strenge: ausgewogen|Strenge: streng" && /Strenge: ausgewogen/.test(o2.chips), JSON.stringify({ ui: o2.ui, opts: o2.opts }));
  /* strict: new run, three points per section call */
  o2r = state.requests.length; const o3c = state.calls.length;
  await page.evaluate(() => { const sel = document.querySelector("#rv-strict"); sel.value = "strict"; sel.dispatchEvent(new Event("change")); }); await page.waitForTimeout(100);
  await page.evaluate(() => doReviewPanel("scientific", "sections")); await page.waitForTimeout(200); await idle();
  const o3 = await page.evaluate(() => ({ strict: S.review.panel.strict, proj: S.project.reviewStrictness, done: !!S.review.panel.editor }));
  const o3p = state.calls.slice(o3c).filter((c) => c.kind === "reviewer" && /REVIEW SCOPE: SECTION GROUP/.test(c.prompt));
  ok("O Gutachten", "Wechsel auf „streng“ startet eine neue Begutachtung; Abschnittsaufrufe fordern dann höchstens 3 Punkte an", o3.strict === "strict" && o3.proj === "strict" && o3.done && o3p.length >= 2 && o3p.every((c) => /At most 3 issues/.test(c.prompt) && /\(e\) a relevant counterargument/.test(c.prompt)), JSON.stringify(Object.assign({ n: o3p.length }, o3)));
  await page.evaluate(() => { S.project.reviewStrictness = "balanced"; saveProjectSoon(); });
  const o4 = await page.evaluate(() => {
    const mk = (n, sev, sec, part) => ({ severity: sev, section: sec, quote: "zitat nummer " + n + " ganz eigene stelle " + n, issue_de: "Punkt " + n, part });
    const many = Array.from({ length: 12 }, (x, i) => mk(i, i < 2 ? "major" : "minor", "Abschnitt " + (i % 4), "s" + i));
    const merged = mergeIssues(many);
    const pr = (n, lv) => partRecord("s1", { heading: "Kohorten" }, { issues: Array.from({ length: n }, (x, i) => ({ severity: "minor", issue_de: "P" + i })) }, "m", lv).issues.length;
    const plan = [{ id: "E1", priority: 1, severity: "critical", clear: false, section: "Einleitung" }, { id: "E2", priority: 2, severity: "major", clear: true, section: "Einleitung" }, { id: "E3", priority: 3, severity: "major", clear: false, section: "Einleitung" }, { id: "E4", priority: 4, severity: "major", clear: true, section: "1 Einleitung" }, { id: "E5", priority: 5, severity: "major", clear: true, section: "Einleitung" }, { id: "E6", priority: 6, severity: "major", clear: null, section: "Fazit" }, { id: "E7", priority: 7, severity: "minor", clear: true, section: "Fazit" }];
    preselectPlan(plan);
    const D = directPlan({ reviewers: { X: { issues: [
      { id: "X1", severity: "major", clear: true, section: "Diskussion", issue_de: "Die Aussage sollte vorsichtiger formuliert und abgeschwächt werden.", suggestion_de: "Relativieren." },
      { id: "X2", severity: "major", clear: true, section: "Diskussion", issue_de: "Die Quellen wurden nur aus Abstracts bewertet; das ist eine Limitation.", suggestion_de: "Als Limitation nennen." },
      { id: "X3", severity: "major", clear: true, section: "Diskussion", issue_de: "Kausale Formulierung bei Querschnittsdaten; bitte abschwächen.", suggestion_de: "Assoziativ formulieren." },
      { id: "X4", severity: "major", clear: true, section: "Diskussion", issue_de: "Weitere Limitationen ergänzen.", suggestion_de: "Mehr Forschung ist nötig." },
      { id: "X5", severity: "major", clear: true, section: "Methodik", issue_de: "Die Methodik berichtet nicht, dass die Extraktion auf Grundlage der Abstracts erfolgte.", suggestion_de: "Datengrundlage im Methodenteil angeben." }] } } });
    return { merged: merged.length, sec: [pr(4, "balanced"), pr(4, "strict"), pr(4, "lenient"), pr(9, undefined)], glob: partRecord("global", null, { issues: Array.from({ length: 9 }, (x, i) => ({ issue_de: "G" + i })) }, "m", "strict").issues.length,
      sel: plan.filter((x) => x.selected).map((x) => x.id).join(","), dSel: D.plan.filter((x) => x.selected).map((x) => x.from[0]).join(","), dDnc: D.do_not_change.flatMap((d) => d.ids).sort().join(","), guardVisible: D.plan.length === 5 && D.plan.filter((x) => x.guard).length === 3 };
  });
  ok("O Gutachten", "Zusammenführung höchstens 8 Punkte je Rolle; Abschnittsteil höchstens 2 (streng 3), Gesamtdurchgang höchstens 5", o4.merged === 8 && o4.sec.join() === "2,3,2,2" && o4.glob === 5, JSON.stringify({ merged: o4.merged, sec: o4.sec, glob: o4.glob }));
  ok("O Gutachten", "Vorauswahl: kritisch und gravierend-eindeutig, höchstens 3 je Abschnitt; gravierend mit clear: false oder ohne Angabe nicht ausgewählt", o4.sel === "E1,E2,E4", o4.sel);
  ok("O Gutachten", "Schutzregel ohne Herausgeber (Einzelgutachten): Abschwächung ohne Fehlaussage, Abstract-Grundlage als Limitation und pauschale Limitationen nicht vorausgewählt, aber sichtbar; Kausalfehler und Methodenbericht bleiben", o4.dSel === "X3,X5" && o4.dDnc === "X1,X2,X4" && o4.guardVisible, JSON.stringify(o4));
  const o5 = await page.evaluate(() => {
    const keep = S.settings.maxRevCycles; delete S.settings.maxRevCycles; const def = maxRevCycles();
    const it = (sev, st, n) => ({ severity: sev, selected: true, done: false, rev: { status: st, attempts: n } });
    const a = [autoRetryable(it("critical", "partial", 1)), autoRetryable(it("major", "partial", 1)), autoRetryable(it("critical", "unresolved", 1))];
    S.settings.maxRevCycles = 2; const b = [autoRetryable(it("critical", "partial", 1)), autoRetryable(it("critical", "unresolved", 1)), autoRetryable(it("major", "unresolved", 1)), autoRetryable(it("critical", "check", 1)), autoRetryable({ verdict: "contradicted", rev: { status: "unresolved", attempts: 1 } })];
    if (keep === undefined) delete S.settings.maxRevCycles; else S.settings.maxRevCycles = keep;
    const acc = [partialAccepted({ verify: { contentLost: [] } }), partialAccepted({ verify: { contentLost: ["Zahl 42 entfallen"] } })];
    return { def, a, b, acc, vp: promptVerifyRevision(S.project, { heading: "X" }, "a", "b", ["Punkt"], 100) };
  });
  ok("O Revision", "maxRevCycles hat den Standard 1; ein Punkt mit „partial“ wird nicht automatisch erneut überarbeitet; Wiederholung nur für kritische Punkte mit „unresolved“", o5.def === 1 && o5.a.join() === "false,false,false" && o5.b.join() === "false,true,false,false,true", JSON.stringify(o5));
  ok("O Revision", "Prüfung der Revision: „resolved“ auch bei abweichender Formulierung; „partial“ gilt ohne Inhaltsverlust als angenommen", o5.acc.join() === "true,false" && o5.vp.includes("\"resolved\" if the concrete problem is fixed, even if the wording differs from the reviewer's suggestion"), JSON.stringify(o5.acc));
  /* ===================== v2.6 Part 2: claim check with evidence rate ===================== */
  state.claimVerdicts = [["PV-CONS", { verdict: "consistent" }], ["PV-GEN", { verdict: "supported", flags: ["generalization"] }], ["PV-NUM", { verdict: "supported", flags: ["numeric"] }], ["PV-ABS", { verdict: "supported", passage: "This passage does not appear anywhere in the abstract of the cited study", passage_id: "A" }], ["PV-POP", { verdict: "supported", flags: ["population"] }]];
  const pq1 = await page.evaluate(async () => {
    const r = S.records.find((x) => x.abstract && !x.fulltext); const sid = S.project.outline.find(isWritable).id;
    const mk = (m) => ({ id: "T" + m, sid, sentence: m + " The main finding was a moderate association with cognitive decline [@" + r.key + "].", keys: [r.key], unknownKeys: [], cited: true });
    const res = await checkClaimBatch(["PV-CONS", "PV-GEN", "PV-NUM", "PV-ABS", "PV-POP"].map(mk), claimChunkCache());
    return { by: Object.fromEntries(res.map((c) => [c.id.slice(1), { v: c.verdict, sel: c.selected, basis: c.basis, com: c.comment_de }])), rate: evidenceRate(res).pct };
  });
  state.claimVerdicts = null;
  const B = pq1.by;
  ok("P Aussagen", "Simulierte Antwort „consistent“ ist nicht vorausgewählt und zählt für die Belegquote", B["PV-CONS"].v === "consistent" && !B["PV-CONS"].sel && pq1.rate === 80, JSON.stringify(pq1));
  ok("P Aussagen", "Gestützte Aussage mit Flag generalization (oder population) bleibt gestützt, nur Hinweis; mit Flag numeric wird sie „overstated“ und ist vorausgewählt", B["PV-GEN"].v === "supported" && !B["PV-GEN"].sel && /Hinweis: Übergeneralisierung/.test(B["PV-GEN"].com) && B["PV-POP"].v === "supported" && B["PV-NUM"].v === "overstated" && B["PV-NUM"].sel && /Herabgestuft wegen: Zahl weicht ab/.test(B["PV-NUM"].com), JSON.stringify(B));
  ok("P Aussagen", "Quelle nur als Abstract, keine gefundene Stelle: bleibt „supported“, Grundlage „Abstract“, kein Revisionspunkt", B["PV-ABS"].v === "supported" && B["PV-ABS"].basis === "Abstract" && !B["PV-ABS"].sel, JSON.stringify(B["PV-ABS"]));
  const pq2 = await page.evaluate(() => {
    const rv = S.review; const keep = rv.claims; const sid = S.project.outline.find(isWritable).id;
    const mk = (i, v, extra) => Object.assign({ id: "Z" + i, sid, sentence: "Satz " + i + " mit Beleg [@R1].", keys: ["R1"], cited: true, verdict: v, flags: [], type: "empirical", selected: false, done: false }, extra || {});
    const set = (list) => { rv.claims = list; applyClaimPreselection(list); S.view = "project"; S.stage = "pruefung"; S.claimFilter = "all"; render(); const el = document.querySelector("#cl-rate"); const ch = el && el.querySelector(".chip");
      return { text: el ? el.textContent : "", level: el ? el.dataset.level : "", kind: ch ? ch.className : "", sel: list.filter((c) => c.selected).map((c) => c.id).join(",") }; };
    const a = set([...Array.from({ length: 6 }, (x, i) => mk(i, "supported")), mk(6, "consistent"), mk(7, "consistent"), mk(8, "overstated", { flags: ["population"] }), mk(9, "unsupported"), mk(10, "unverifiable")]);
    const csv = buildClaimsCsv(); const rep = buildReport([]);
    const b = set([...Array.from({ length: 9 }, (x, i) => mk(i, i % 2 ? "consistent" : "supported")), mk(9, "contradicted", { flags: ["conflict"] })]);
    const c = set([...Array.from({ length: 7 }, (x, i) => mk(i, "supported")), mk(7, "overstated"), mk(8, "unsupported"), mk(9, "overstated", { flags: ["causal"] })]);
    const d = set([...Array.from({ length: 6 }, (x, i) => mk(i, "supported")), mk(6, "overstated"), mk(7, "unsupported"), mk(8, "unsupported"), mk(9, "contradicted")]);
    rv.claims = keep; S.claimFilter = "work"; render();
    return { a, b, c, d, csv: /Zählt für die Belegquote/.test(csv.split("\r\n")[0]) && /Belegquote: 80 % \(gut belegt\)/.test(csv), rep: /- Belegquote: 80 % \(gut belegt\)\. 8 von 10 Aussagen sind gestützt oder mit den Quellen vereinbar\. Das ist ein gutes Ergebnis\./.test(rep) && /Ab 80 % gestützter oder vereinbarer Aussagen gilt ein Manuskript als gut belegt/.test(rep) };
  });
  ok("P Aussagen", "8 von 10 gestützt oder vereinbar ergibt 80 %, grün, „gut belegt“, mit dem Satz aus 2.4; im Prüfbericht und in der CSV", pq2.a.level === "good" && /\bok\b/.test(pq2.a.kind) && pq2.a.text.includes("Belegquote 80 % · gut belegt") && pq2.a.text.includes("8 von 10 Aussagen sind gestützt oder mit den Quellen vereinbar. Das ist ein gutes Ergebnis.") && pq2.a.sel === "" && pq2.csv && pq2.rep, JSON.stringify({ a: pq2.a, csv: pq2.csv, rep: pq2.rep }));
  ok("P Aussagen", "Ein widersprochener Satz ist bei 90 % Belegquote trotzdem vorausgewählt; unter 80 % zusätzlich überdehnte und nicht gestützte Aussagen; 70 % gelb, 60 % rot", pq2.b.sel === "Z9" && /Belegquote 90 %/.test(pq2.b.text) && pq2.c.level === "fair" && /\bwarn\b/.test(pq2.c.kind) && /überwiegend belegt/.test(pq2.c.text) && pq2.c.sel === "Z7,Z8,Z9" && pq2.d.level === "low" && /\bbad\b/.test(pq2.d.kind) && /Belegung überarbeiten/.test(pq2.d.text), JSON.stringify({ b: pq2.b, c: pq2.c, d: pq2.d }));
  const pq3 = await page.evaluate(async (pid) => {
    const rv = S.review; const keep = JSON.stringify(rv.claims || []); const sid = S.project.outline.find(isWritable).id;
    rv.claims = [{ id: "Cold1", sid, sentence: "Ein älterer Satz mit Beleg [@R1].", keys: ["R1"], cited: true, verdict: "partial", selected: true, done: false, comment_de: "früher teilweise" }];
    await Store.save(P.part(pid, "review"), rv); await openProject(pid); S.stage = "pruefung"; S.claimFilter = "all"; render();
    const c = S.review.claims[0]; const row = [...document.querySelectorAll(".rec")].find((e) => e.textContent.includes("Ein älterer Satz mit Beleg"));
    const out = { v: c.verdict, sel: c.selected, shown: !!row && row.textContent.includes("teilweise gestützt (frühere Prüfung)"), box: !!(row && row.querySelector("input[type=checkbox]")), auto: pendingRevisionItems(true).some((x) => x.id === "Cold1") };
    S.review.claims = JSON.parse(keep); await Store.save(P.part(pid, "review"), S.review); S.claimFilter = "work"; render();
    return out;
  }, pidK);
  ok("P Aussagen", "Altes Projekt mit „partial“ zeigt „teilweise gestützt (frühere Prüfung)“ ohne Vorauswahl; von Hand wählbar", pq3.v === "partial" && pq3.sel === false && pq3.shown && pq3.box && !pq3.auto, JSON.stringify(pq3));
  const pq4 = await page.evaluate(() => {
    const p = S.project; const W = p.outline.filter(isWritable); const disc = W.find((s) => secRole(p, s) === "discussion"); const body = W.find((s) => secRole(p, s) === "body");
    const pw = promptWrite(p, body, buildWriteContext(body)); const pc = promptClaims("SRC", [{ id: "c1", keys: ["R1"], sentence: "x" }]); const pr = promptRevise(p, body, "Text.", "1. x", "");
    const pd = promptWrite(p, disc, buildWriteContext(disc)); const keepD = p.dataBasisLimitation; p.dataBasisLimitation = true; const pd2 = promptWrite(p, disc, buildWriteContext(disc)); const pr2 = promptRevise(p, body, "Text.", "1. x", ""); p.dataBasisLimitation = keepD;
    const pcl = promptClassify(p, [{ id: "u1", sentence: "x", role: "conclusion" }]);
    S.view = "project"; S.stage = "manuskript"; render(); const cb = document.querySelector("#ms-databasis");
    return { w: pw.includes(CLAIM_FIT_RULE) && pw.includes(CLAIM_FIT_WRITE), c: pc.includes(CLAIM_FIT_RULE) && pc.includes('"supported"|"consistent"|"overstated"|"contradicted"|"unsupported"|"unverifiable"') && !pc.includes('"partial"'), r: pr.includes(CLAIM_FIT_RULE),
      lim: pd.includes(DATA_BASIS_RULE) && !pw.includes(DATA_BASIS_RULE) && pr.includes(DATA_BASIS_RULE), lim2: !pd2.includes(DATA_BASIS_RULE) && pd2.includes("DATA BASIS:") && !pr2.includes(DATA_BASIS_RULE), cls: /contested: for interpretative/.test(pcl) && /u1 \| conclusion \| x/.test(pcl), ui: !!cb && !cb.checked && keepD === false };
  });
  ok("P Aussagen", "promptWrite und promptClaims (und promptRevise) enthalten CLAIM_FIT_RULE; promptClaims kennt die neue Skala ohne „partial“", pq4.w && pq4.c && pq4.r, JSON.stringify(pq4));
  ok("P Aussagen", "Limitationen: Diskussion und Revision erhalten die Regel gegen Abstract-, Volltext- und KI-Limitationen; Projekteinstellung „Datengrundlage als Limitation nennen“ (Standard aus) hebt sie auf", pq4.lim && pq4.lim2 && pq4.ui, JSON.stringify(pq4));
  const pq5 = await page.evaluate(() => {
    const cv = (x, role) => classifyVerdict(x, role).verdict;
    const k = [cv({ claim_type: "interpretative", needs_source: false, marked: false, contested: false }, "conclusion"), cv({ claim_type: "interpretative", marked: false, contested: true }, "body"), cv({ claim_type: "hypothesis", marked: true }, "body"), cv({ claim_type: "empirical", needs_source: true }, "body"), cv({ claim_type: "none" }, "body"), cv({ claim_type: "interpretative", marked: false }, "discussion")];
    const ins = claimInstruction({ cited: true, verdict: "overstated", sentence: "S [@R1].", comment_de: "kausal formuliert", key: "R1", passage: "P", location: "Abstract" });
    return { k: k.join(","), ins, sel: [claimPreselect({ verdict: "argument" }, null), claimResolved({ verdict: "argument" }), claimResolved({ verdict: "consistent" })].join(",") };
  });
  ok("P Aussagen", "Sätze ohne Zitation: Kennzeichnung nur, wenn eine strittige empirische Behauptung als Tatsache erscheint; die eigene Argumentation (auch Zusammenfassung in Einleitung, Diskussion, Fazit) bleibt ohne Kennzeichnung", pq5.k === "argument,interpretation_unlabeled,interpretation,unsupported,none,argument" && pq5.sel === "false,true,true", JSON.stringify(pq5));
  ok("P Aussagen", "Anweisung für markierte Aussagen: nur die Abweichung korrigieren, Aussagekraft behalten, präzisieren statt abschwächen, höchstens eine einschränkende Wendung", pq5.ins.includes("ist überdehnt (kausal formuliert). Korrigiere nur die genannte Abweichung (Zahl, Population, Kausalsprache oder Widerspruch). Behalte die Aussagekraft und das Argument. Präzisiere statt abzuschwächen: nenne Population, Design oder Größenordnung. Füge keine pauschale Einschränkung hinzu, höchstens eine einschränkende Wendung."), pq5.ins);
  /* ===================== v2.6 Part 3: the revision protects the argument ===================== */
  const q1 = await page.evaluate(() => {
    const sec = S.project.outline.find(isWritable);
    const pr = promptRevise(S.project, sec, "Erster Absatz [@R1].", "1. Punkt", "(none)", { budget: 200 });
    const parts = pr.split("\n\n"); const iScope = parts.findIndex((x) => x.startsWith("SCOPE (strict):"));
    return { strength: iScope > 0 && parts[iScope + 1] === STRENGTH_RULES, fit: pr.includes(CLAIM_FIT_RULE), text: STRENGTH_RULES.startsWith("PRESERVE THE ARGUMENT: Keep the argumentative force of the section. Fix the specific problem by precise scoping (population, setting, design, magnitude), not by general hedging.") && STRENGTH_RULES.endsWith("To make room, cut repetitions and announcements only, never arguments."), budget: /cutting repetitions, announcements and filler words/.test(pr) && !/restated findings/.test(pr) };
  });
  ok("Q Aussagekraft", "promptRevise enthält STRENGTH_RULES direkt nach SCOPE und CLAIM_FIT_RULE; Platz schaffen nur Wiederholungen, Ankündigungen und Füllwörter", q1.strength && q1.fit && q1.text && q1.budget, JSON.stringify(q1));
  const QP1 = "Prediction models for dementia were developed in samples that exclude adults with intellectual disability [@R1]. This exclusion may limit their validity for this group.";
  const QP2 = "Adults with Down syndrome develop Alzheimer pathology decades earlier than the general population [@R2]. Screening instruments could miss the change from a lifelong baseline.";
  const QP3 = "Therefore, clinicians need instruments that are validated in this population [@R3]. Informant reports alone suggest a decline only late in its course.";
  const q2 = await page.evaluate(([P1, P2, P3]) => {
    const before = [P1, P2, P3].join("\n\n"); const plan = paragraphPlan(before, [{ item: { id: "E1", quote: "were developed in samples that exclude adults" } }]);
    const A1 = P1.replace("exclude adults", "systematically exclude adults");
    const a = protectParagraphs(before, [A1, P2, P3.replace("Therefore, clinicians", "Clinicians therefore").replace("alone suggest", "alone show")].join("\n\n"), plan);
    const b = protectParagraphs(before, [A1, P2.replace("Adults with Down syndrome", "Moreover, adults with Down syndrome"), P3].join("\n\n"), plan);
    const c = protectParagraphs(before, [A1, P2.replace("decades earlier", "possibly somewhat earlier"), P3].join("\n\n"), plan);
    const d = protectParagraphs(before, [A1, P3].join("\n\n"), plan);
    const none = paragraphPlan(before, [{ item: { id: "E2", quote: "", issue_de: "Allgemein." } }]);
    return { affected: [...plan.affected].join(), a: { restored: a.restored.map((x) => x.kind).join(), p3: a.text.split("\n\n")[2] === P3, p1: a.text.includes("systematically exclude") }, b: { kept: b.kept, moreover: b.text.includes("Moreover, adults"), restored: b.restored.length }, c: { restored: c.restored.map((x) => x.kind).join(), p2: c.text.split("\n\n")[1] === P2 }, d: { restored: d.restored.map((x) => x.kind).join(), n: d.text.split("\n\n").length }, none: none.skipped };
  }, [QP1, QP2, QP3]);
  ok("Q Aussagekraft", "Absatzschutz: ein simulierter Revisionstext, der einen nicht betroffenen Absatz ändert, wird für diesen Absatz wörtlich wiederhergestellt; der betroffene Absatz behält die Änderung", q2.affected === "0" && q2.a.restored === "changed" && q2.a.p3 && q2.a.p1 && q2.d.restored === "deleted" && q2.d.n === 3, JSON.stringify(q2));
  ok("Q Aussagekraft", "Absatzschutz, Ausnahme: nur die Anschlussformulierung im ersten Satz nach einem geänderten Absatz bleibt; eine Abschwächung im selben Satz wird zurückgesetzt; ohne auffindbare Textstelle kein Absatzschutz", q2.b.kept === 1 && q2.b.moreover && q2.b.restored === 0 && q2.c.restored === "changed" && q2.c.p2 && /ohne auffindbare Textstelle/.test(q2.none), JSON.stringify(q2));
  const q3 = await page.evaluate(([P1, P2, P3]) => {
    const before = [P1, P2, P3].join("\n\n");
    const doubled = [P1, P2.replace("decades earlier", "possibly decades earlier").replace("could miss", "might perhaps miss"), P3.replace("suggest a decline", "seem to suggest a decline")].join("\n\n");
    const en = hedgeStats(before, "en"), en2 = hedgeStats(doubled, "en"), de = hedgeStats("Die Daten deuten darauf hin, dass die Wirkung möglicherweise eher gering ist; sie könnte vermutlich tendenziell schwanken.", "de");
    const it = (issue, sug) => [{ item: { issue_de: issue, suggestion_de: sug } }];
    return { en: en.hits, en2: en2.hits, de: de.hits, terms: Object.keys(de.terms).sort().join(","), flag: hedgeCheck(before, doubled, "en", false).flag, asked: hedgeCheck(before, doubled, "en", true).flag, small: hedgeCheck(before, P1.replace("exclude", "may exclude") + "\n\n" + P2 + "\n\n" + P3, "en", false).flag,
      q: [asksQualification(it("Kausale Formulierung trotz Beobachtungsdaten.", "Assoziativ formulieren.")), asksQualification(it("Redundanz zwischen zwei Absätzen.", "Zweiten Absatz straffen.")), asksQualification([{ item: { verdict: "overstated" } }]), asksQualification([{ item: { verdict: "contradicted" } }]), asksQualification(null, "Bitte die Limitationen ergänzen")].join() };
  }, [QP1, QP2, QP3]);
  ok("Q Aussagekraft", "hedgeStats zählt Abschwächungen (Deutsch und Englisch); doppelte Dichte ohne entsprechende Anweisung wird markiert, mit Anweisung oder bei einem einzelnen Zusatz nicht", q3.en === 3 && q3.en2 === 6 && q3.de === 6 && q3.flag && !q3.asked && !q3.small && q3.q === "true,false,true,false,true", JSON.stringify(q3));
  /* end to end: one section with three paragraphs, one reviewer point in the first */
  const qSetup = async () => page.evaluate(([P1, P2, P3]) => {
    const sec = S.project.outline.filter(isWritable)[1]; const old = S.sections[sec.id].text;
    setSectionText(sec.id, [P1, P2, P3].join("\n\n"), "Testfassung"); return { sid: sec.id, heading: sec.heading, old };
  }, [QP1, QP2, QP3]);
  const qs = await qSetup();
  state.reviseOverride = (cur) => cur.includes("were developed in samples") ? cur.replace("exclude adults", "systematically exclude adults").replace("Therefore, clinicians", "Clinicians therefore") : null;
  const q4 = await page.evaluate(async ([sid, P3]) => {
    const sec = S.project.outline.find((x) => x.id === sid); const n0 = S.log.entries.length;
    const item = { id: "QX1", severity: "major", section: sec.heading, quote: "were developed in samples that exclude adults", issue_de: "Präzisieren, welche Stichproben gemeint sind.", suggestion_de: "Stichproben benennen." };
    const rep = await reviseCore(sec, "1. " + item.issue_de, new AbortController().signal, () => {}, "Test Absatzschutz", { items: [{ item, txt: item.issue_de + " Betroffene Stelle: \"" + item.quote + "\"" }] });
    const t = S.sections[sid].text; const card = revisionCard(rep).textContent;
    return { status: rep.status, restored: rep.protect && rep.protect.restored.map((x) => x.kind).join(), p3: t.split("\n\n")[2] === P3, p1: t.includes("systematically exclude"), card: /Aussagekraft erhalten/.test(card) && /Absatzschutz/.test(card) && /1 nicht betroffener Absatz wörtlich wiederhergestellt/.test(card), log: S.log.entries.slice(n0).some((e) => /Absatzschutz: 1 Absatz wörtlich wiederhergestellt/.test(e.text)), weak: rep.weakened.length, protectPrompt: true };
  }, [qs.sid, QP3]);
  const q4p = (state.calls.filter((c) => c.kind === "revise").pop() || {}).prompt || "";
  ok("Q Aussagekraft", "Revision im Ablauf: nicht betroffener Absatz wird wiederhergestellt; Wiederherstellung im Revisionsprotokoll und Projektprotokoll; Chip „Aussagekraft erhalten“", q4.restored === "changed" && q4.p3 && q4.p1 && q4.card && q4.log && q4.weak === 0 && q4p.includes("PRESERVE THE ARGUMENT: Keep the argumentative force of the section.") && /restored verbatim after the revision/.test(q4p), JSON.stringify(q4));
  /* hedging doubled without an instruction that asks for it: status "abgeschwächt", hint and "Rücknehmen" */
  await qSetup();
  state.reviseOverride = (cur) => cur.includes("were developed in samples") ? cur.replace("decades earlier", "possibly decades earlier").replace("could miss the change from a lifelong baseline.", "might perhaps miss the change from a lifelong baseline. This may possibly reflect diagnostic overshadowing.").replace("alone suggest", "alone seem to suggest") : null;
  const q5 = await page.evaluate(async ([sid, P1, P2, P3]) => {
    const sec = S.project.outline.find((x) => x.id === sid); const lang0 = S.project.lang; S.project.lang = "en";
    const item = { id: "QX2", severity: "minor", section: sec.heading, quote: "Screening instruments could miss the change", issue_de: "Redundanz zwischen zwei Absätzen.", suggestion_de: "Zweiten Absatz straffen." };
    const rep = await reviseCore(sec, "1. " + item.issue_de, new AbortController().signal, () => {}, "Test Abschwächung", { items: [{ item, txt: item.issue_de }] }).finally(() => { S.project.lang = lang0; });
    S.stage = "manuskript"; render(); await new Promise((r) => setTimeout(r, 80));
    const card = revisionCard(rep); const btns = [...card.querySelectorAll("button")].map((b) => b.textContent.trim());
    const note = document.querySelector("#wk-" + sid); const noteTxt = note ? note.textContent : "";
    const hedged = S.sections[sid].text.includes("possibly decades earlier");
    const ub = document.querySelector("#wku-" + sid); const ubOk = !!ub && ub.textContent.trim() === "Rücknehmen"; if (ub && !ub.disabled) ub.click(); else undoWeakened(sec); await new Promise((r) => setTimeout(r, 80));
    return { status: rep.status, applied: rep.applied !== false, hedge: rep.hedge, n: rep.weakened.length, chip: /abgeschwächt \(\d+ Sätze\)/.test(card.textContent), hint: /Abgeschwächt\./.test(card.textContent), btns, note: /Abgeschwächt\./.test(noteTxt) && ubOk, hedged, undone: S.sections[sid].text === [P1, P2, P3].join("\n\n") && !S.sections[sid].weakened };
  }, [qs.sid, QP1, QP2, QP3]);
  ok("Q Aussagekraft", "Revisionstext mit doppelter Abschwächungsdichte ohne entsprechende Anweisung erhält „abgeschwächt“ mit Hinweis, Chip „abgeschwächt (n Sätze)“ und Schaltfläche „Rücknehmen“; Rücknehmen stellt den Text wieder her", q5.status === "weakened" && q5.applied && q5.hedge.flag && q5.n >= 2 && q5.chip && q5.hint && q5.btns.includes("Rücknehmen") && q5.note && q5.hedged && q5.undone, JSON.stringify(q5));
  /* autopilot: a verification with an entry in "weakened" prevents the adoption */
  await qSetup();
  state.reviseOverride = (cur) => cur.includes("were developed in samples") ? cur.replace("Adults with Down syndrome develop", "Adults with Down syndrome tend to develop") : null;
  state.verifyWeakened = ["Adults with Down syndrome tend to develop"];
  const q6 = await page.evaluate(async ([sid, P1, P2, P3]) => {
    const sec = S.project.outline.find((x) => x.id === sid); const rv = S.review; const keepRounds = rv.autoRounds;
    const sel = [...reviewIssues(), ...visibleClaims()].filter((x) => x.selected && !x.done); sel.forEach((x) => { x.selected = false; });
    const item = { id: "EQ1", priority: 99, severity: "critical", clear: true, section: sec.heading, quote: "Adults with Down syndrome develop Alzheimer pathology", issue_de: "Zahl der Jahre angeben.", suggestion_de: "Größenordnung nennen.", selected: true, done: false };
    rv.panel.editor.plan.push(item);
    try {
      await applyRevisionsCore({ signal: new AbortController().signal, update: () => {} }, { auto: true });
      const rep = rv.revisions[0]; const s = S.sections[sid]; const card = revisionCard(rep).textContent;
      return { status: rep.status, applied: rep.applied, kept: s.text === [P1, P2, P3].join("\n\n"), item: { done: item.done, selected: item.selected, rev: item.rev && item.rev.status }, hist: /verworfene Revision · abgeschwächt/.test((s.history[0] || {}).note || ""), card: /abgeschwächt, nicht übernommen/.test(card) && /abgeschwächt \(1 Satz\)/.test(card), pending: pendingRevisionItems(false).includes(item), retry: autoRetryable(item) };
    } finally { rv.panel.editor.plan = rv.panel.editor.plan.filter((x) => x !== item); sel.forEach((x) => { x.selected = true; }); rv.autoRounds = keepRounds; }
  }, [qs.sid, QP1, QP2, QP3]);
  state.verifyWeakened = null; state.reviseOverride = null;
  ok("Q Aussagekraft", "Autopilot: Eine Verifikationsantwort mit einem Eintrag in „weakened“ verhindert die Übernahme; der Abschnitt behält den Text vor der Revision, der Punkt bleibt offen und wird nicht automatisch wiederholt", q6.status === "weakened" && q6.applied === false && q6.kept && !q6.item.done && q6.item.selected && q6.item.rev === "weakened" && q6.hist && q6.card && q6.pending && !q6.retry, JSON.stringify(q6));
  const q7 = await page.evaluate(() => { const k = S.settings.revBudget; S.settings.revBudget = "nogrowth"; const sec = { id: "x", target_words: 400 }; const r = [revisionBudget(sec, 380, "review", 200), revisionBudget(sec, 380, "review", 10), revisionBudget(sec, 380, "review", -50), revisionBudget(sec, 380, "manual", 200)].join(); S.settings.revBudget = k; return r; });
  ok("Q Aussagekraft", "Wortbudget: Revision darf einen Abschnitt bis 5 % über sein Wortziel bringen, solange das Manuskript insgesamt im Ziel bleibt", q7 === "420,390,380,440", q7);
  await page.evaluate(([sid, old]) => { setSectionText(sid, old, "nach Test wiederhergestellt"); S.stage = "pruefung"; render(); }, [qs.sid, qs.old]);
  /* ===================== v2.6 Part 4: costs ===================== */
  const r1 = await page.evaluate(() => { const e = scenarioCost("efficient", "anthropic"), b = scenarioCost("balanced", "anthropic"); return { e: Math.round(e.total * 100) / 100, b: Math.round(b.total * 100) / 100, first: Object.keys(MODEL_PRESETS)[0], rec: !!MODEL_PRESETS.efficient.rec, de: MODEL_PRESETS.efficient.de, plan: Object.keys(e.byPlan).length }; });
  const bp = metrics.bootPreset || {};
  ok("R Kosten", "Simulierter Standardlauf (Szenario aus dem Befund, simulierte Tokenzahlen) mit „Effizient“ kostet höchstens 10 $ und weniger als mit „Ausgewogen“", r1.e > 0 && r1.e <= 10 && r1.e < r1.b && r1.plan === 8, JSON.stringify(r1));
  ok("R Kosten", "„Effizient (Ziel 7 bis 10 $)“ ist empfohlen und Standard neuer Installationen: Extraktion mit Haiku, Bewertung mit niedriger Denkstufe, Schreiben je Rolle (Einleitung mittel, Hauptteil niedrig), Synthese mit Opus", r1.first === "efficient" && r1.rec && r1.de === "Effizient (Ziel 7 bis 10 $)" && bp.preset === "efficient" && bp.extract === "claude-haiku-5-5" && bp.appraiseEffort === "low" && bp.writeOpening === "medium" && bp.writeBody === "low" && bp.synthesis === "claude-opus-5-5", JSON.stringify(bp));
  const r2 = await page.evaluate(() => {
    const rd = usageCost("claude-opus-5-5", { input: 0, output: 0, cacheRead: 1000000, reported: true }); const wr = usageCost("claude-opus-5-5", { input: 0, output: 0, cacheWrite: 1000000, reported: true });
    const p = S.project; const keep = JSON.stringify(p.usage); const c0 = (p.usage && p.usage.cost) || 0; const s0 = ((((p.usage || {}).byPlan || {}).schreiben) || {}).saved || 0;
    addUsage("claude-opus-5-5", { input: 1000, output: 0, cacheRead: 100000, reported: true }, { task: "write" }); const d = p.usage.cost - c0; const plan = p.usage.byPlan.schreiben || {};
    p.usage = JSON.parse(keep); saveProjectSoon();
    return { read: rd.cost, write: wr.cost, savedRead: rd.saved, d, planSaved: (plan.saved || 0) - s0, fable: usageCost("claude-fable-5-2", { cacheRead: 1000000, reported: true }).cost, sonnet: usageCost("claude-sonnet-5-5", { cacheRead: 1000000, reported: true }).cost, haiku: usageCost("claude-haiku-5-5", { cacheRead: 50000, reported: true }).cost };
  });
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  ok("R Kosten", "addUsage berechnet Cache-Lesezugriffe für Opus 5.5 mit 0,05 des Eingabepreises (Sonnet 5.5 0,05, Fable 5.2 0,025, Haiku 5.5 0,1), Cache-Schreiben mit 1,25; die Ersparnis wird je Etappe verbucht", near(r2.read, 0.2) && near(r2.write, 5) && near(r2.savedRead, 3.8) && near(r2.d, (1000 * 4 + 100000 * 4 * 0.05) / 1e6) && near(r2.planSaved, 100000 * 4 * 0.95 / 1e6) && near(r2.sonnet, 0.1) && near(r2.fable, 0.2) && near(r2.haiku, 50000 * 0.1 * 0.1 / 1e6), JSON.stringify(r2));
  const r3 = await page.evaluate(() => ({ hi: usageCost("claude-haiku-5-5", { input: 120000, output: 10000, reported: true }).cost, lo: usageCost("claude-haiku-5-5", { input: 90000, output: 10000, reported: true }).cost, mixed: usageCost("claude-haiku-5-5", { input: 30000, cacheRead: 80000, reported: true }).cost, est: estTokens("x".repeat(3600), "claude-haiku-5-5"), estO: estTokens("x".repeat(3600), "gpt-6.1-sol") }));
  ok("R Kosten", "Ein Haiku-Aufruf mit 120 000 Eingabe-Tokens wird mit dem höheren Tarif berechnet (0,50 $ und 2,50 $ je Million), einer mit 90 000 mit dem normalen; Cache zählt zur Grenze; Schätzung für Claude mit Faktor 1,3", near(r3.hi, (120000 * 0.5 + 10000 * 2.5) / 1e6) && near(r3.lo, (90000 * 0.1 + 10000 * 0.5) / 1e6) && near(r3.mixed, (30000 * 0.5 + 80000 * 0.5 * 0.1) / 1e6) && r3.est === 1300 && r3.estO === 1000, JSON.stringify(r3));
  /* grouped section review: four sections of 800 words, two reviewers */
  const pidR = await newProject({ type: "narrative", question: "Welche Kosten entstehen bei der gruppierten Begutachtung eines Manuskripts?", words: 3200, lang: "en", mode: "academic" });
  const r4s = await page.evaluate(() => {
    const p = S.project; const txt = (tag) => Array.from({ length: 80 }, (x, i) => "Sentence " + tag + " number " + i + " explains one further aspect of it.").join(" ");
    p.outline = [["Introduction", "opening"], ["Evidence on prediction", "body"], ["Evidence on validity", "body"], ["Conclusions", "conclusion"]].map(([hd, role], i) => ({ id: "rs" + i, heading: hd, level: 1, role, target_words: 800, keys: [] }));
    for (const sc of p.outline) setSectionText(sc.id, txt(sc.id), "Test");
    delete S.settings.reviewGroupWords; S.stage = "pruefung"; S.review.panel = null; render();
    return { words: p.outline.map((sc) => words(secText(sc))), groups: Object.values(reviewGroups(p)).map((g) => g.length), plan: p.costPlan };
  });
  const r4r0 = state.requests.length; const r4c0 = state.calls.length; state.groupCalls = [];
  await page.evaluate(() => doReviewPanel("scientific", "sections")); await page.waitForTimeout(200); await idle();
  const r4 = await page.evaluate(() => { const P0 = S.review.panel; S.settings.reviewGroupWords = 1; return { parts: P0.partIds, units: reviewUnits(P0), editor: !!P0.editor, a: P0.reviewers.A.issues.length, b: P0.reviewers.B.issues.length, prog: reviewProgressText(P0), labels: P0.partIds.map((id) => partLabel(P0, id)) }; });
  const r4q = state.requests.slice(r4r0).filter((r) => r.kind === "reviewer"); const r4g = r4q.filter((r) => r.scope === "section"), r4gl = r4q.filter((r) => r.scope === "global");
  const r4p = (state.calls.slice(r4c0).find((c) => /REVIEW SCOPE: SECTION GROUP/.test(c.prompt)) || {}).prompt || "";
  ok("R Kosten", "Vier Abschnitte zu je 800 Wörtern und zwei Rollen: zwei Gruppenaufrufe für beide Gutachter (Feld „role“ je Punkt) und zwei Gesamtdurchgänge; Speichern je Gruppe, Zusammenführung und Herausgeber wie in 2.5", r4s.words.every((w) => w === 800) && r4s.groups.length === 2 && r4g.length === 2 && r4gl.length === 2 && r4g.every((r) => r.role === "G" && r.cached) && state.groupCalls.length === 2 && state.groupCalls.every((g) => g.roles.join() === "A,B") && /"role": "A"\|"B"/.test(r4p) && /FOCI:\n- A: /.test(r4p) && r4.units.total === 4 && r4.units.done === 4 && r4.editor && r4.a >= 2 && r4.b === 2 && /4 von 4 Teilen fertig/.test(r4.prog), JSON.stringify({ r4s: r4s.groups, g: r4g.length, gl: r4gl.length, calls: state.groupCalls, units: r4.units, labels: r4.labels }));
  ok("R Kosten", "Neues Projekt erhält einen Kostenplan (Standardbudget aus den Einstellungen, Anteile in Prozent, automatische Anpassung an)", r4s.plan && r4s.plan.budget === 15 && r4s.plan.auto === true && r4s.plan.shares.extraktion === 20 && r4s.plan.shares.schreiben === 25 && r4s.plan.shares.reserve === 10 && Object.values(r4s.plan.shares).reduce((a, b) => a + b, 0) === 100, JSON.stringify(r4s.plan));
  /* cost plan: a stage over its share first gets a lower effort, then a cheaper model; synthesis, opening, discussion and conclusion keep both */
  const r5r0 = state.requests.length;
  const r5 = await page.evaluate(async () => {
    const p = S.project; const keepU = JSON.stringify(p.usage); const keepCfg = JSON.stringify(S.settings.taskCfg || {}); const n0 = S.log.entries.length;
    const M = "claude-sonnet-5-5", W = "claude-opus-5-5"; const inTok = 5000, out = 6000; const share = planShare(p, "extraktion");
    const eLow = planEstimate(M, inTok, out, "low"), eMed = planEstimate(M, inTok, out, "medium");
    p.usage.byPlan = Object.assign({}, p.usage.byPlan, { extraktion: { cost: share - (eLow + eMed) / 2 } });
    const a = planAdjust(p, { task: "appraise", planStage: "extraktion", model: M, effort: "medium", inTok, out });
    p.usage.byPlan.extraktion = { cost: share };
    const b = planAdjust(p, { task: "appraise", planStage: "extraktion", model: M, effort: "medium", inTok, out });
    p.usage.byPlan.schreiben = { cost: planShare(p, "schreiben") }; p.usage.byPlan.synthese = { cost: planShare(p, "synthese") };
    const wr = (role) => planAdjust(p, { task: "write", planStage: "schreiben", role, model: W, effort: "medium", inTok: 20000, out: 3000 });
    const op = wr("opening"), di = wr("discussion"), co = wr("conclusion"), bo = wr("body");
    const sy = planAdjust(p, { task: "synthesis", planStage: "synthese", model: W, effort: "medium", inTok: 30000, out: 8000 });
    S.settings.taskCfg = Object.assign({}, S.settings.taskCfg, { appraise: { effort: "medium" } });
    await new Promise((res) => run("Kostenplantest", async () => {
      await ai("Give a preliminary appraisal of each study below.\n\n(none)", { task: "appraise", json: true, noCache: true });
      await ai("Antworte kurz.", { task: "write", role: "opening", effort: "medium" }); await ai("Antworte kurz.", { task: "write", role: "conclusion", effort: "medium" });
    }, { kind: "extract" }).then(res));
    const log = S.log.entries.slice(n0).map((e) => e.text); const task = S.tasks.items[0];
    p.usage = JSON.parse(keepU); S.settings.taskCfg = JSON.parse(keepCfg); saveProjectSoon();
    return { a, b, op, di, co, bo, sy, log, status: task.status, notes: task.planNotes || [] };
  });
  const r5q = state.requests.slice(r5r0);
  const unchanged = (x) => x.model === "claude-opus-5-5" && x.effort === "medium" && !x.lowered && !x.downgraded;
  ok("R Kosten", "Überschreitet die Extraktion ihren Anteil, sinkt zuerst die Denkstufe (mittel auf niedrig, gleiches Modell); reicht das nicht, folgt das nächstgünstigere Modell; beides steht im Protokoll", r5.a.effort === "low" && r5.a.model === "claude-sonnet-5-5" && r5.a.lowered && !r5.a.downgraded && r5.b.effort === "low" && r5.b.model === "claude-haiku-5-5" && r5.b.downgraded && r5.log.some((t) => /^Kostenplan: Etappe „Extraktion und Bewertung“ würde ihren Anteil überschreiten .*Denkstufe für Methodische Bewertung von mittel auf niedrig gesenkt/.test(t)) && r5.log.some((t) => /Methodische Bewertung läuft mit Claude Haiku 5\.5 statt Claude Sonnet 5\.5/.test(t)), JSON.stringify({ a: r5.a, b: r5.b, log: r5.log }));
  ok("R Kosten", "Einleitung, Diskussion, Fazit und Synthese behalten Modell und Denkstufe, auch wenn ihre Etappe den Anteil ausgeschöpft hat; ein Hauptteilabschnitt wird herabgestuft", unchanged(r5.op) && unchanged(r5.di) && unchanged(r5.co) && unchanged(r5.sy) && r5.bo.effort === "low" && r5.bo.model === "claude-sonnet-5-5", JSON.stringify({ op: r5.op, co: r5.co, bo: r5.bo, sy: r5.sy }));
  ok("R Kosten", "Im Lauf: die Bewertung geht mit dem günstigeren Modell hinaus, Einleitung und Fazit mit ihrem Modell und mittlerer Denkstufe; die Hinweise stehen auch an der Aufgabe", r5.status === "completed" && r5q.length === 3 && r5q[0].model === "claude-haiku-5-5" && r5q.slice(1).every((r) => r.model === "claude-opus-5-5" && r.effort === "medium") && r5.notes.length >= 2, JSON.stringify(r5q.map((r) => [r.kind, r.model, r.effort])));
  /* run bar, cost report with plan and CSV, price table, recommendation and scenario costs */
  const r6 = await page.evaluate(async () => {
    let line = ""; await new Promise((res) => run("Planzeile", async () => { renderRunbar(); line = (document.querySelector("#run-plan") || {}).textContent || ""; }, { kind: "review" }).then(res));
    showCosts(); const tb = document.querySelector("#cost-plan"); const head = tb ? [...tb.querySelectorAll("thead th")].map((x) => x.textContent) : []; const rows = tb ? tb.querySelectorAll("tbody tr").length : 0; const csvBtn = !!document.querySelector("#cost-csv");
    const csv = buildCostCsv(S.project); $("#modal").hidden = true;
    openSettings(); const pt = document.querySelector("#price-table"); const pd = (document.querySelector("#price-date") || {}).textContent || ""; const costs = (document.querySelector("#preset-costs") || {}).textContent || ""; const synth = !!document.querySelector("#synth-top");
    const prices = pt ? [...pt.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent)) : [];
    S.view = "project"; render(); editProjectMeta(); const pm = !!document.querySelector("#pm-plan") && !!document.querySelector("#pm-plan-auto"); $("#modal").hidden = true;
    return { line, head, rows, csvBtn, csvHead: csv.replace(/^﻿/, "").split("\r\n")[0], csvN: csv.split("\r\n").length, pd, costs, synth, opus: (prices.find((r) => /Opus 5\.5/.test(r[0])) || []).slice(1), haiku: (prices.find((r) => /Haiku 5\.5/.test(r[0])) || []).slice(1), pm };
  });
  ok("R Kosten", "Vor jedem Lauf zeigt die Laufanzeige geschätzte Kosten und den Rest der Etappe im Kostenplan", /^Kostenplan „Gutachten“: geschätzt ca\. [\d.,]+ \$ · Rest der Etappe [\d.,]+ \$ von 1,50 \$$/.test(r6.line), r6.line);
  ok("R Kosten", "Kostenbericht „Nach Etappe“ mit Plan, Ist, Abweichung, Kosten je 1000 Wörter und Ersparnis durch Caching; Export als CSV", r6.head.join("|") === "Etappe|Plan|Ist|Abweichung|je 1000 Wörter|Ersparnis durch Caching|Aufrufe" && r6.rows === 10 && r6.csvBtn && r6.csvHead === "Bereich;Etappe oder Aufgabe;Anteil (%);Plan (USD);Ist (USD);Abweichung (USD);je 1000 Wörter (USD);Ersparnis durch Caching (USD);Aufrufe;Tokens" && r6.csvN >= 11, JSON.stringify({ head: r6.head, rows: r6.rows, csv: r6.csvHead }));
  ok("R Kosten", "Einstellungen: Preistabelle mit Cache-Preisen und langem Haiku-Tarif, Preisstand 5.12.2026 und Hinweis zum Aktualisieren; geschätzte Kosten je Voreinstellung; Synthese wahlweise mit dem größten Modell; Kostenplan im Projekt einstellbar", /Preisstand 5\.12\.2026/.test(r6.pd) && /prüfe sie bei Bedarf/.test(r6.pd) && r6.opus.join("|") === "4,00 $|20,00 $|0,20 $|5,00 $|–" && /über 100\.000 Eingabe-Tokens: 0,50 \$ \/ 2,50 \$/.test(r6.haiku[4] || "") && /Effizient ca\. [\d,]+ \$/.test(r6.costs) && /Ausgewogen ca\./.test(r6.costs) && r6.synth && r6.pm, JSON.stringify({ pd: r6.pd.slice(0, 80), opus: r6.opus, haiku: r6.haiku, costs: r6.costs.slice(-160) }));
  /* migration: a project of an earlier version receives a cost plan with the automatic adjustment switched off */
  const r7 = await page.evaluate(async () => { await openProject("p_legacy22"); const p = S.project; return { cp: p.costPlan, byPlan: Object.keys((p.usage || {}).byPlan || {}), budget: p.budget }; });
  ok("R Kosten", "Projekt einer früheren Version erhält beim Öffnen einen Kostenplan (vorhandenes Budget übernommen, sonst 10 $); die automatische Anpassung bleibt dort aus, bis die Autorin sie einschaltet", r7.cp && r7.cp.budget === (r7.budget > 0 ? r7.budget : 10) && r7.cp.auto === false && r7.cp.shares.revision === 12, JSON.stringify(r7));
  /* two consecutive write calls send the same cached prefix */
  const r8r0 = state.requests.length;
  const r8 = await page.evaluate(async (id) => {
    await openProject(id); const secs = S.project.outline.filter(isWritable).slice(0, 2); const keep = secs.map((sc) => [sc.id, (S.sections[sc.id] || {}).text || ""]);
    const pa = promptWriteParts(S.project, secs[0], buildWriteContext(secs[0])), pb = promptWriteParts(S.project, secs[1], buildWriteContext(secs[1]));
    await new Promise((res) => run("Präfixtest", async ({ signal, update }) => { for (const sc of secs) await writeSectionCore(sc, signal, update); }, { kind: "writeAll" }).then(res));
    for (const [sid, t] of keep) setSectionText(sid, t, "nach Test wiederhergestellt");
    return { same: pa.prefix === pb.prefix, bodyDiff: pa.body !== pb.body, prefixHasRules: pa.prefix.includes(CITATION_RULES) && pa.prefix.includes("MANUSCRIPT OUTLINE"), bodyHasTask: /TASK: Write the section/.test(pa.body) && /SOURCES:/.test(pa.body) };
  }, pidB);
  const r8w = state.requests.slice(r8r0).filter((r) => r.kind === "write");
  ok("R Kosten", "Zwei Schreibaufrufe nacheinander senden denselben cachePrefix (Kontext, Gattung, Stil- und Zitierregeln, Gliederung, Synthese und Argumentationsplan vorn; Abschnitt und Quellen danach)", r8.same && r8.bodyDiff && r8.prefixHasRules && r8.bodyHasTask && r8w.length >= 2 && r8w.slice(0, 2).every((r) => r.cached) && r8w[0].prefixHash && r8w[0].prefixHash === r8w[1].prefixHash, JSON.stringify({ r8, w: r8w.map((r) => r.prefixHash) }));
  /* second passes with the mid model: claims (during the benchmark), extraction where quotes were not found, screening of unclear records */
  const rcq = state.requests.filter((r) => r.kind === "claims_recheck"), rcl = state.requests.filter((r) => r.kind === "claims");
  const r9c0 = await page.evaluate(() => { const c = (S.review.claims || []).find((x) => x.recheck); return c ? { first: c.recheck.first, model: c.recheck.model } : null; });
  /* a second verdict that differs replaces the first and names both; earlier tests change single verdicts by hand, so this runs on its own batch */
  state.recheckVerdict = "unsupported";
  const r9c = await page.evaluate(async () => {
    const c = (S.review.claims || []).find((x) => x.cited && x.keys.length && x.keys.some((k) => recHasText(recByKey(k))) && !/always invalid|fully resolved/.test(x.sentence));
    if (!c) return null; const b = [Object.assign({}, c, { id: "rq1", sentence: c.sentence.replace(/\.$/, "") + " beyond any reasonable doubt." })];
    const out = await checkClaimBatch(b, claimChunkCache(), null); const j = out[0];
    return { first: j.recheck && j.recheck.first, v: j.verdict, model: j.recheck && j.recheck.model, com: j.comment_de };
  });
  state.recheckVerdict = null;
  ok("R Kosten", "Zweites Urteil: Aussagen, die nicht gestützt oder vereinbar sind, prüft ein mittleres Modell erneut (Sonnet statt Haiku); weicht es ab, ersetzt es das erste, und der Kommentar nennt beide", rcq.length >= 1 && rcq.every((r) => r.model === "claude-sonnet-5-5" && r.cached) && rcl.length && rcl.every((r) => r.model === "claude-haiku-5-5") && r9c0 && r9c0.model === "claude-sonnet-5-5" && !!r9c0.first && r9c && r9c.first === "unverifiable" && r9c.v === "unsupported" && r9c.model === "claude-sonnet-5-5" && /Zweitprüfung Zweites Urteil durch Claude Sonnet 5\.5; erstes Urteil: nicht prüfbar\./.test(r9c.com || ""), JSON.stringify({ n: rcq.length, r9c0, r9c }));
  const exq0 = state.requests.filter((r) => r.kind === "extract_recheck").length; state.recheckFixes = true;
  const r9x = await page.evaluate(async () => { await new Promise((res) => run("Datenextraktion", (ctx) => extractCore(ctx, true), { kind: "extract" }).then(res)); const r = S.records.find((x) => /Testdatensatz 04/.test(x.title)); return r && r.extraction ? { rc: r.extraction.recheck, ev: (r.evidence || []).map((q) => q.vstatus) } : null; });
  state.recheckFixes = false; const exq = state.requests.filter((r) => r.kind === "extract_recheck");
  ok("R Kosten", "Zweite Extraktion: weniger als die Hälfte der Belege gefunden, ein mittleres Modell extrahiert neu; das Ergebnis ersetzt die erste Extraktion nur, wenn mehr Belege gefunden werden", exq0 >= 1 && exq.length > exq0 && exq.every((r) => r.model === "claude-sonnet-5-5") && r9x && r9x.rc && r9x.rc.before === 0 && r9x.rc.found >= 1 && r9x.ev.some((v) => v === "exact" || v === "close"), JSON.stringify({ exq0, n: exq.length, r9x }));
  state.screenUnsure = true; const scq0 = state.requests.length;
  const r9s = await page.evaluate(async () => { await new Promise((res) => run("Screening", (ctx) => screenCore(ctx, true), { kind: "screen" }).then(res)); const r = S.records.find((x) => /Testdatensatz 01/.test(x.title)); return r ? { dec: r.screen.decision, rc: r.screen.recheck } : null; });
  state.screenUnsure = false; const scq = state.requests.slice(scq0);
  ok("R Kosten", "Zweiter Blick: „unklar“ aus dem Screening mit Haiku entscheidet ein mittleres Modell neu; Screening und zweiter Blick mit Cache-Präfix", scq.some((r) => r.kind === "screen" && r.model === "claude-haiku-5-5" && r.cached) && scq.filter((r) => r.kind === "screen_recheck").length === 1 && scq.filter((r) => r.kind === "screen_recheck").every((r) => r.model === "claude-sonnet-5-5" && r.cached) && r9s && r9s.dec === "include" && r9s.rc && r9s.rc.first === "unsure", JSON.stringify({ r9s, k: scq.map((r) => r.kind + ":" + r.model) }));
  ok("Regression", "Keine JavaScript-Fehler im gesamten Durchlauf", !errs.length, errs.slice(0, 3).join(" || "));
  const bad = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date().toISOString(), passed: results.length - bad.length, total: results.length, results, metrics, mock: true }, null, 1));
  fs.writeFileSync(path.join(OUT, "console.log"), log.join("\n"));
  console.log("\n" + (results.length - bad.length) + " von " + results.length + " Prüfungen bestanden (Mock-Tests).");
  console.log("Metriken: " + JSON.stringify(metrics));
  await browser.close(); process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });
