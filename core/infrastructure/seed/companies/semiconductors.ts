import { adr, gics, listed, sic } from "../builders";
import type { CompanyRecord } from "../records";

export const semiconductorCompanies: readonly CompanyRecord[] = [
  {
    id: "nvidia",
    name: "NVIDIA",
    country: "US",
    listings: [listed("NASDAQ", "NVDA")],
    classifications: [gics("45301020", "Semiconductors"), sic("3674", "Semiconductors & Related Devices")],
    summary:
      "Fabless designer of GPUs, accelerated-computing platforms and data-center networking. Owns the design and software stack; outsources wafer fabrication, packaging and system assembly.",
  },
  {
    id: "tsmc",
    name: "TSMC",
    country: "TW",
    listings: [listed("TWSE", "2330"), adr("NYSE", "TSM")],
    classifications: [gics("45301020", "Semiconductors"), sic("3674", "Semiconductors & Related Devices")],
    summary:
      "Taiwan Semiconductor Manufacturing Company — the largest contract chipmaker and the leader in leading-edge logic and CoWoS advanced packaging.",
  },
  {
    id: "samsung-electronics",
    name: "Samsung Electronics",
    country: "KR",
    listings: [listed("KRX", "005930")],
    classifications: [gics("45202030", "Technology Hardware, Storage & Peripherals")],
    summary: "Memory (DRAM, HBM, NAND), contract foundry and consumer electronics conglomerate.",
  },
  {
    id: "sk-hynix",
    name: "SK hynix",
    country: "KR",
    listings: [listed("KRX", "000660")],
    classifications: [gics("45301020", "Semiconductors")],
    summary: "Memory maker and the leading supplier of HBM for AI accelerators.",
    ownership: "SK Group company; SK Square is the largest shareholder.",
  },
  {
    id: "micron",
    name: "Micron Technology",
    country: "US",
    listings: [listed("NASDAQ", "MU")],
    classifications: [gics("45301020", "Semiconductors"), sic("3674", "Semiconductors & Related Devices")],
    summary: "US memory maker (DRAM, HBM, NAND) and the only US-headquartered HBM supplier.",
  },
  {
    id: "ase",
    name: "ASE Technology",
    country: "TW",
    listings: [listed("TWSE", "3711"), adr("NYSE", "ASX")],
    classifications: [gics("4530", "Semiconductors & Semiconductor Equipment"), sic("3674", "Semiconductors & Related Devices")],
    summary: "World's largest outsourced semiconductor assembly and test (OSAT) group.",
    ownership: "Parent of SPIL (Siliconware Precision Industries), which NVIDIA names as a packaging and test partner.",
  },
  {
    id: "amkor",
    name: "Amkor Technology",
    country: "US",
    listings: [listed("NASDAQ", "AMKR")],
    classifications: [gics("4530", "Semiconductors & Semiconductor Equipment"), sic("3674", "Semiconductors & Related Devices")],
    summary: "US-headquartered OSAT with advanced-packaging capacity in Asia and a new site in Arizona.",
  },
  {
    id: "arm",
    name: "Arm Holdings",
    country: "GB",
    listings: [adr("NASDAQ", "ARM")],
    classifications: [gics("45301020", "Semiconductors"), sic("3674", "Semiconductors & Related Devices")],
    summary: "Licenses the Arm CPU architecture and core designs used across mobile, cloud and NVIDIA's Grace CPU.",
    ownership: "Majority-owned by SoftBank Group.",
  },
];
