import type { DependencyRecord } from "../records";

/** Tier 3: the hidden layer beneath equipment and substrates. */
export const equipmentAndSubstrateDependencies: readonly DependencyRecord[] = [
  {
    dependent: "asml",
    supplier: "carl-zeiss-smt",
    capability: "lithography-optics",
    criticality: "critical",
    evidence: "disclosed",
    source: "ASML annual report — Carl Zeiss SMT is ASML's sole supplier of optical components",
    rationale: "Sole supplier of the mirrors and projection optics in every ASML EUV and DUV scanner.",
  },
  {
    dependent: "asml",
    supplier: "trumpf",
    capability: "euv-source-laser",
    criticality: "critical",
    evidence: "reported",
    source: "Industry and press reports",
    rationale: "Builds the high-power CO2 drive laser that generates EUV light in every ASML EUV scanner.",
  },
  {
    dependent: "ibiden",
    supplier: "ajinomoto",
    capability: "substrate-dielectric-film",
    criticality: "critical",
    evidence: "reported",
    source: "Industry and press reports",
    rationale: "ABF is the de-facto standard build-up dielectric for high-end substrates; Ajinomoto is the near-sole supplier.",
  },
  {
    dependent: "unimicron",
    supplier: "ajinomoto",
    capability: "substrate-dielectric-film",
    criticality: "critical",
    evidence: "reported",
    source: "Industry and press reports",
    rationale: "ABF is the de-facto standard build-up dielectric for high-end substrates; Ajinomoto is the near-sole supplier.",
  },
  {
    dependent: "ibiden",
    supplier: "nittobo",
    capability: "glass-fiber-cloth",
    criticality: "high",
    evidence: "reported",
    source: "Industry and press reports (2025 T-glass shortage)",
    rationale: "Low-CTE T-glass cloth for large AI-package substrates; tight supply was reported in 2025.",
  },
  {
    dependent: "unimicron",
    supplier: "nittobo",
    capability: "glass-fiber-cloth",
    criticality: "high",
    evidence: "reported",
    source: "Industry and press reports (2025 T-glass shortage)",
    rationale: "Low-CTE T-glass cloth for large AI-package substrates; tight supply was reported in 2025.",
  },
];
