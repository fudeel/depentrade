import type { CapabilityRecord } from "./records";

/**
 * Functional taxonomy: what a company needs, independent of how its supplier
 * is officially classified. `constrained` marks capabilities whose capacity is
 * currently the binding limit (judgment as of the coverage review date).
 */
export const capabilities: readonly CapabilityRecord[] = [
  // Design & IP
  {
    id: "eda-software",
    name: "Chip design software (EDA)",
    domain: "design",
    description: "Software to design, simulate, verify and sign off chips before manufacturing.",
    upside: "Faster tools, quicker tape-outs",
    downside: "Tool access cut, design delays",
  },
  {
    id: "cpu-ip",
    name: "CPU architecture licence",
    domain: "design",
    description: "Licensed instruction-set architecture and CPU core designs.",
    upside: "Better cores, faster CPUs",
    downside: "Licence dispute, roadmap delay",
  },

  // Wafer fabrication
  {
    id: "leading-edge-foundry",
    name: "Leading-edge foundry",
    domain: "fabrication",
    description: "Contract manufacturing of logic wafers on the most advanced process nodes.",
    constrained: true,
    upside: "More capacity, better yields",
    downside: "Capacity shortfall, outages, price hikes",
  },

  // Memory
  {
    id: "hbm",
    name: "High-bandwidth memory",
    domain: "memory",
    description: "Vertically stacked DRAM placed next to the GPU die inside data-center accelerators.",
    constrained: true,
    upside: "More stacks, more accelerators shipped",
    downside: "Supply shortfall, qualification delays",
  },
  {
    id: "graphics-dram",
    name: "Graphics memory (GDDR)",
    domain: "memory",
    description: "High-speed DRAM soldered next to gaming and workstation GPUs.",
    upside: "Faster, cheaper memory",
    downside: "Shortages, price spikes",
  },

  // Packaging & substrates
  {
    id: "advanced-packaging",
    name: "CoWoS packaging",
    domain: "packaging",
    description: "Integrates GPU dies and HBM stacks on a silicon interposer; the main AI-accelerator capacity bottleneck.",
    constrained: true,
    upside: "More CoWoS capacity, more GPUs",
    downside: "Packaging bottleneck caps shipments",
  },
  {
    id: "osat",
    name: "Assembly & test (OSAT)",
    domain: "packaging",
    description: "Back-end assembly, packaging and final test performed outside the foundry.",
    upside: "Extra back-end capacity",
    downside: "Assembly and test backlogs",
  },
  {
    id: "ic-substrate",
    name: "Package substrates",
    domain: "packaging",
    description: "Multilayer build-up (ABF) substrates that carry the packaged chip and route its signals and power.",
    constrained: true,
    upside: "More substrate supply",
    downside: "Substrate shortage stalls packaging",
  },

  // Systems integration
  {
    id: "system-assembly",
    name: "Board & rack assembly",
    domain: "systems",
    description: "Contract manufacturing of GPU modules, baseboards and complete rack-scale systems.",
    upside: "Faster rack build-outs",
    downside: "Assembly delays, quality issues",
  },
  {
    id: "power-thermal",
    name: "Power & cooling",
    domain: "systems",
    description: "Power shelves, power conversion and liquid cooling for dense GPU racks.",
    upside: "Denser racks, easier deployment",
    downside: "Customer deployments slip",
  },

  // Networking & optics
  {
    id: "optical-module-manufacturing",
    name: "Transceiver manufacturing",
    domain: "networking",
    description: "Contract manufacturing of optical transceivers and networking subsystems.",
    upside: "More transceiver capacity",
    downside: "Networking shipments slip",
  },
  {
    id: "optical-components",
    name: "Lasers & optical fiber",
    domain: "networking",
    description: "Lasers, photonic components and fiber connectivity for transceivers and co-packaged optics.",
    upside: "Cheaper, faster optics",
    downside: "Laser shortage slows networking",
  },

  // Manufacturing equipment
  {
    id: "euv-lithography",
    name: "EUV lithography",
    domain: "equipment",
    description: "Extreme-ultraviolet scanners required to print the smallest features on advanced nodes.",
    upside: "More tools, next nodes sooner",
    downside: "No new capacity, node delays",
  },
  {
    id: "deposition-etch",
    name: "Deposition & etch tools",
    domain: "equipment",
    description: "Tools that deposit, pattern-transfer, etch and clean the layers of a wafer.",
    upside: "More tools, faster ramps",
    downside: "Long lead times slow ramps",
  },
  {
    id: "process-control",
    name: "Inspection & metrology",
    domain: "equipment",
    description: "Systems that find defects and measure features to keep yields up.",
    upside: "Higher yields",
    downside: "Yield losses",
  },
  {
    id: "test-equipment",
    name: "Test equipment",
    domain: "equipment",
    description: "Automated test systems that screen wafers and packaged chips.",
    upside: "Faster test throughput",
    downside: "Test bottleneck",
  },
  {
    id: "dicing-grinding",
    name: "Dicing & grinding",
    domain: "equipment",
    description: "Wafer thinning, dicing and polishing equipment, essential for stacked and 2.5D packages.",
    upside: "Faster package flow",
    downside: "Back-end slowdown",
  },
  {
    id: "tc-bonding",
    name: "HBM bonders",
    domain: "equipment",
    description: "Thermo-compression bonders that stack DRAM dies into HBM cubes.",
    upside: "More HBM output",
    downside: "HBM stacking bottleneck",
  },
  {
    id: "lithography-optics",
    name: "Lithography optics",
    domain: "equipment",
    description: "Mirrors and projection optics inside lithography scanners.",
    upside: "More scanners built",
    downside: "Scanner production halts",
  },
  {
    id: "euv-source-laser",
    name: "EUV source lasers",
    domain: "equipment",
    description: "High-power CO2 lasers that create the tin plasma emitting EUV light.",
    upside: "Brighter source, more wafers per hour",
    downside: "Scanner output drops",
  },

  // Materials & chemicals
  {
    id: "silicon-wafers",
    name: "Silicon wafers",
    domain: "materials",
    description: "Polished 300 mm silicon wafers, the raw substrate of every chip.",
    upside: "Ample, cheaper wafers",
    downside: "Wafer shortage, price hikes",
  },
  {
    id: "photoresist",
    name: "Photoresists",
    domain: "materials",
    description: "Light-sensitive chemicals used to pattern wafers during lithography.",
    upside: "Finer features",
    downside: "Resist shortage halts lithography",
  },
  {
    id: "industrial-gases",
    name: "Industrial gases",
    domain: "materials",
    description: "Ultra-pure bulk and specialty gases consumed by fabs.",
    upside: "Stable, cheaper supply",
    downside: "Gas outage stops fabs",
  },
  {
    id: "process-chemicals",
    name: "Chemicals & filtration",
    domain: "materials",
    description: "CMP slurries, filters, purifiers and high-purity materials handling.",
    upside: "Higher purity, better yields",
    downside: "Contamination, yield loss",
  },
  {
    id: "substrate-dielectric-film",
    name: "ABF build-up film",
    domain: "materials",
    description: "Insulating film laminated between copper layers of high-end package substrates.",
    upside: "More ABF supply",
    downside: "ABF shortage caps substrates",
  },
  {
    id: "glass-fiber-cloth",
    name: "Low-CTE glass cloth",
    domain: "materials",
    description: "Specialty glass cloth that keeps large substrates dimensionally stable.",
    constrained: true,
    upside: "More T-glass capacity",
    downside: "T-glass shortage caps substrates",
  },

  // Logistics
  {
    id: "air-logistics",
    name: "Air freight",
    domain: "logistics",
    description: "Time-critical, high-value shipping of chips, modules and systems.",
    upside: "Faster delivery",
    downside: "Shipping delays",
  },
];
