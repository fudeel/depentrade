import { gics, listed, sic } from "../builders";
import type { CompanyRecord } from "../records";

export const softwareAndServicesCompanies: readonly CompanyRecord[] = [
  {
    id: "synopsys",
    name: "Synopsys",
    country: "US",
    listings: [listed("NASDAQ", "SNPS")],
    classifications: [gics("45103010", "Application Software"), sic("7372", "Services-Prepackaged Software")],
    summary: "Largest EDA vendor: synthesis, verification and sign-off software plus semiconductor IP.",
  },
  {
    id: "cadence",
    name: "Cadence Design Systems",
    country: "US",
    listings: [listed("NASDAQ", "CDNS")],
    classifications: [gics("45103010", "Application Software"), sic("7372", "Services-Prepackaged Software")],
    summary: "EDA vendor for design, verification and hardware emulation (Palladium).",
  },
  {
    id: "siemens",
    name: "Siemens",
    country: "DE",
    listings: [listed("XETRA", "SIE")],
    classifications: [gics("20105010", "Industrial Conglomerates")],
    summary: "Industrial conglomerate whose Siemens EDA unit (formerly Mentor Graphics) makes Calibre physical-verification tools.",
    ownership: "EDA is a small part of the group; exposure is heavily diluted.",
  },
  {
    id: "fedex",
    name: "FedEx",
    country: "US",
    listings: [listed("NYSE", "FDX")],
    classifications: [gics("20301010", "Air Freight & Logistics"), sic("4513", "Air Courier Services")],
    summary: "Global express air-freight and logistics network.",
  },
  {
    id: "ups",
    name: "UPS",
    country: "US",
    listings: [listed("NYSE", "UPS")],
    classifications: [gics("20301010", "Air Freight & Logistics"), sic("4210", "Trucking & Courier Services (No Air)")],
    summary: "Global parcel, air-freight and supply-chain logistics company.",
  },
  {
    id: "dhl-group",
    name: "DHL Group",
    country: "DE",
    listings: [listed("XETRA", "DHL")],
    classifications: [gics("20301010", "Air Freight & Logistics")],
    summary: "Global express, freight-forwarding and contract-logistics group (legal name Deutsche Post AG).",
  },
];
