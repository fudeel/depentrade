import type { DependencyRecord } from "../records";

const INDUSTRY_REPORTS = "Industry and press reports";
const ASML_EUV = "ASML is the only commercial EUV scanner supplier (widely reported customer)";

const record = (
  dependent: string,
  supplier: string,
  capability: string,
  criticality: DependencyRecord["criticality"],
  rationale: string,
  source = INDUSTRY_REPORTS,
): DependencyRecord => ({ dependent, supplier, capability, criticality, evidence: "reported", source, rationale });

/** Tier 2: what the foundry, memory makers and OSATs depend on. */
export const chipmakerDependencies: readonly DependencyRecord[] = [
  // TSMC
  record("tsmc", "asml", "euv-lithography", "critical", "EUV scanners are required for every node from 7 nm-class down, including NVIDIA's 4N/4NP.", ASML_EUV),
  record("tsmc", "applied-materials", "deposition-etch", "high", "Deposition, etch, CMP and implant tools across TSMC's fabs."),
  record("tsmc", "lam-research", "deposition-etch", "high", "Etch and deposition tools."),
  record("tsmc", "tokyo-electron", "deposition-etch", "high", "Coater/developers paired with every EUV scanner, plus etch and deposition."),
  record("tsmc", "kla", "process-control", "high", "Wafer inspection and metrology; KLA dominates process control."),
  record("tsmc", "shin-etsu", "silicon-wafers", "high", "300 mm prime wafers."),
  record("tsmc", "sumco", "silicon-wafers", "high", "300 mm prime wafers."),
  record("tsmc", "globalwafers", "silicon-wafers", "medium", "300 mm wafers."),
  record("tsmc", "tokyo-ohka-kogyo", "photoresist", "high", "EUV and ArF photoresists."),
  record("tsmc", "shin-etsu", "photoresist", "high", "EUV and ArF photoresists."),
  record("tsmc", "linde", "industrial-gases", "high", "On-site bulk gas plants and specialty gases for Taiwanese fabs."),
  record("tsmc", "air-liquide", "industrial-gases", "high", "Ultra-pure bulk and specialty gases."),
  record("tsmc", "entegris", "process-chemicals", "medium", "Filtration, purification and CMP consumables."),
  record("tsmc", "advantest", "test-equipment", "medium", "Testers for wafer-level and final test of AI accelerators."),
  record("tsmc", "disco", "dicing-grinding", "medium", "Wafer thinning and dicing for CoWoS and stacked dies."),

  // Samsung Electronics (foundry and memory)
  record("samsung-electronics", "asml", "euv-lithography", "critical", "EUV for advanced foundry nodes and DRAM.", ASML_EUV),
  record("samsung-electronics", "lam-research", "deposition-etch", "high", "Etch and deposition, especially for memory."),
  record("samsung-electronics", "applied-materials", "deposition-etch", "high", "Deposition, etch and CMP tools."),
  record("samsung-electronics", "tokyo-electron", "deposition-etch", "high", "Coater/developers, etch and deposition."),

  // SK hynix
  record("sk-hynix", "asml", "euv-lithography", "critical", "EUV for the advanced DRAM nodes HBM is built on.", ASML_EUV),
  record("sk-hynix", "hanmi-semiconductor", "tc-bonding", "high", "Main supplier of thermo-compression bonders that stack HBM dies."),
  record("sk-hynix", "lam-research", "deposition-etch", "high", "Etch and deposition for DRAM."),
  record("sk-hynix", "applied-materials", "deposition-etch", "high", "Deposition and etch tools."),
  record("sk-hynix", "tokyo-electron", "deposition-etch", "high", "Coater/developers, etch and deposition."),

  // Micron
  record("micron", "asml", "euv-lithography", "high", "EUV for Micron's newest (1-gamma) DRAM node.", ASML_EUV),
  record("micron", "hanmi-semiconductor", "tc-bonding", "medium", "Thermo-compression bonders for HBM stacking."),
  record("micron", "applied-materials", "deposition-etch", "high", "Deposition and etch tools."),
  record("micron", "lam-research", "deposition-etch", "high", "Etch and deposition for DRAM and NAND."),
  record("micron", "tokyo-electron", "deposition-etch", "high", "Coater/developers, etch and deposition."),

  // OSATs
  record("ase", "advantest", "test-equipment", "medium", "Final-test systems for high-end SoCs."),
  record("ase", "disco", "dicing-grinding", "medium", "Dicing and grinding for advanced packages."),
  record("amkor", "advantest", "test-equipment", "medium", "Final-test systems for high-end SoCs."),
  record("amkor", "disco", "dicing-grinding", "medium", "Dicing and grinding for advanced packages."),
];
