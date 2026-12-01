import { gics, listed, sic } from "../builders";
import type { CompanyRecord } from "../records";

const SEMI_EQUIPMENT = gics("45301010", "Semiconductor Materials & Equipment");

export const equipmentCompanies: readonly CompanyRecord[] = [
  {
    id: "asml",
    name: "ASML",
    country: "NL",
    listings: [listed("EURONEXT_AMSTERDAM", "ASML"), listed("NASDAQ", "ASML")],
    classifications: [SEMI_EQUIPMENT, sic("3559", "Special Industry Machinery, NEC")],
    summary: "The only commercial maker of EUV lithography scanners; also leads DUV lithography.",
  },
  {
    id: "applied-materials",
    name: "Applied Materials",
    country: "US",
    listings: [listed("NASDAQ", "AMAT")],
    classifications: [SEMI_EQUIPMENT, sic("3674", "Semiconductors & Related Devices")],
    summary: "Largest wafer-fab equipment maker: deposition, etch, implant, CMP and inspection tools.",
  },
  {
    id: "lam-research",
    name: "Lam Research",
    country: "US",
    listings: [listed("NASDAQ", "LRCX")],
    classifications: [SEMI_EQUIPMENT, sic("3559", "Special Industry Machinery, NEC")],
    summary: "Etch and deposition equipment leader, especially strong in memory fabs.",
  },
  {
    id: "kla",
    name: "KLA",
    country: "US",
    listings: [listed("NASDAQ", "KLAC")],
    classifications: [SEMI_EQUIPMENT, sic("3827", "Optical Instruments & Lenses")],
    summary: "Dominant supplier of wafer inspection and metrology (process control) systems.",
  },
  {
    id: "tokyo-electron",
    name: "Tokyo Electron",
    country: "JP",
    listings: [listed("TSE", "8035")],
    classifications: [SEMI_EQUIPMENT],
    summary: "Japan's largest chip-equipment maker; near-monopoly in EUV coater/developers, plus etch and deposition.",
  },
  {
    id: "advantest",
    name: "Advantest",
    country: "JP",
    listings: [listed("TSE", "6857")],
    classifications: [SEMI_EQUIPMENT],
    summary: "Leading maker of automated test equipment for SoCs and memory, including AI accelerators.",
  },
  {
    id: "disco",
    name: "DISCO",
    country: "JP",
    listings: [listed("TSE", "6146")],
    classifications: [SEMI_EQUIPMENT],
    summary: "Dominant maker of wafer dicing, grinding and polishing equipment.",
  },
  {
    id: "hanmi-semiconductor",
    name: "Hanmi Semiconductor",
    country: "KR",
    listings: [listed("KRX", "042700")],
    classifications: [SEMI_EQUIPMENT],
    summary: "Korean equipment maker known for thermo-compression bonders used to stack HBM.",
  },
  {
    id: "carl-zeiss-smt",
    name: "Carl Zeiss SMT",
    country: "DE",
    listings: [],
    classifications: [],
    summary: "Semiconductor optics division of the Zeiss group; builds the mirrors and projection optics for ASML scanners.",
    ownership: "Private: part of the Zeiss group, owned by the Carl Zeiss Foundation. ASML holds a 24.9% stake in Carl Zeiss SMT Holding.",
  },
  {
    id: "trumpf",
    name: "TRUMPF",
    country: "DE",
    listings: [],
    classifications: [],
    summary: "Machine-tool and laser maker; builds the high-power CO2 drive lasers in ASML's EUV light source.",
    ownership: "Private, family-owned.",
  },
];
