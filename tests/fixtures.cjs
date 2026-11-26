/* TEST FIXTURES. These are synthetic records for automated tests, not real publications. Every title starts with
   "Testdatensatz" and every DOI uses the non-registered prefix 10.0000. They must never be cited. */
const Q = "How does the underrepresentation of individuals with lifelong cognitive impairments in dementia research affect the clinical applicability and validity of cognitive decline prediction models?";
const A = (last, fore) => ({ last, fore, initials: "" });
const S = [
  ["Adults with intellectual disability were excluded from 41 of 50 dementia cohorts in the registry analysis.", "Exclusion was most often justified by assumed difficulties with standard cognitive tests.", "The authors call for adapted assessment protocols."],
  ["Prediction models for cognitive decline were developed in samples without lifelong cognitive impairment.", "Calibration was poor when the models were applied to adults with Down syndrome.", "Recalibration improved discrimination only modestly."],
  ["Baseline cognitive scores of adults with intellectual disability fell below the floor of common screening instruments.", "Floor effects masked decline in a quarter of the sample.", "Instruments designed for this population detected change earlier."],
  ["Clinicians reported low confidence in applying dementia risk tools to patients with intellectual disability.", "Most respondents relied on informant reports instead of standardised tests.", "Training needs were reported across settings."],
  ["Dementia onset occurred on average two decades earlier in adults with Down syndrome than in the general population.", "Age at onset varied widely between individuals.", "Amyloid accumulation preceded clinical symptoms by several years."],
  ["Diagnostic overshadowing delayed the recognition of cognitive decline in community services.", "Behavioural changes were attributed to the disability rather than to dementia.", "Delays exceeded two years in many cases."],
  ["External validation of three prediction models showed systematic overestimation of risk in a learning disability register.", "Model performance differed by level of intellectual disability.", "No model reported results for this group in the development study."],
  ["A systematic review identified twelve studies on cognitive assessment in intellectual disability and dementia.", "Most studies used small convenience samples.", "Reporting of validation procedures was incomplete."],
  ["Qualitative interviews with carers described gradual losses of everyday skills as the first signs of decline.", "Carers felt that standard memory tests missed these changes.", "Participants asked for observation-based tools."],
  ["Recruitment protocols of large ageing cohorts listed cognitive impairment as an exclusion criterion in most cases.", "Few protocols offered accessible consent procedures.", "The exclusion reduced the external validity of cohort findings."],
  ["Including adults with intellectual disability in a model update changed the predicted risk ranking for this subgroup.", "The update required informant-based predictors.", "Sample size limited the precision of the estimates."],
  ["Inequalities in health service access persisted for adults with intellectual disability across the lifespan.", "Annual health checks were unevenly implemented.", "Access barriers were greatest in rural areas."],
];
const designs = ["cross-sectional registry analysis", "prediction model validation cohort", "cohort study", "cross-sectional survey", "cohort study", "qualitative interview study", "prediction model validation cohort", "systematic review", "qualitative interview study", "cross-sectional document analysis", "prediction model development cohort", "cross-sectional study"];
const levels = ["cross", "cohort", "cohort", "cross", "cohort", "qual", "cohort", "sr_ma", "qual", "cross", "cohort", "cross"];
const records = S.map((s, i) => ({
  pmid: String(90000001 + i), pmcid: "", doi: "10.0000/rs-test." + (i + 1), title: "Testdatensatz " + String(i + 1).padStart(2, "0") + ": " + s[0].replace(/\.$/, ""), abstract: s.join(" "),
  authors: [A("Muster" + (i + 1), "Anna"), A("Beispiel", "Ben")], year: String(2012 + (i % 12)), journal: "Journal of Test Data", journalAbbr: "J Test Data", volume: String(10 + i), issue: "1", pages: (100 + i * 10) + "-" + (109 + i * 10),
  pubTypes: ["Journal Article"], keywords: ["intellectual disability", "dementia", "prediction model"], language: "eng", sources: ["PubMed"], verified: "pubmed", url: "", _design: designs[i], _level: levels[i],
}));
module.exports = { Q, records, sentences: S };
