import { capabilities } from "./capabilities";
import { equipmentCompanies } from "./companies/equipment";
import { hardwareCompanies } from "./companies/hardware";
import { materialsCompanies } from "./companies/materials";
import { semiconductorCompanies } from "./companies/semiconductors";
import { softwareAndServicesCompanies } from "./companies/software-and-services";
import { chipmakerDependencies } from "./dependencies/chipmakers";
import { equipmentAndSubstrateDependencies } from "./dependencies/equipment-and-substrates";
import { nvidiaDependencies } from "./dependencies/nvidia";
import type { Dataset } from "./records";

/**
 * The curated research dataset. SIC codes were checked against SEC EDGAR on
 * 2026-11-30; GICS codes are recorded only at the level that is known.
 */
export const seedDataset: Dataset = {
  companies: [
    ...semiconductorCompanies,
    ...equipmentCompanies,
    ...materialsCompanies,
    ...hardwareCompanies,
    ...softwareAndServicesCompanies,
  ],
  capabilities,
  dependencies: [...nvidiaDependencies, ...chipmakerDependencies, ...equipmentAndSubstrateDependencies],
  coverage: [
    {
      companyId: "nvidia",
      status: "researched",
      reviewedOn: "2026-11-30",
      scope:
        "Tier 1 suppliers named by NVIDIA or widely reported, the foundry/memory/OSAT tier beneath them, and the sole-source equipment and materials layer. Customers, cloud partners and software dependencies are out of scope.",
    },
  ],
};
