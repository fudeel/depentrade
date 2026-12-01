import type { Metadata } from "next";
import { Suspense } from "react";
import { getCoveredCompanyIds, getDependencyChainView } from "@/app/_lib/dependency-chain";
import { getPriceForecastView } from "@/app/_lib/price-forecast";
import { ChainHeader } from "@/components/chain/ChainHeader";
import { ChainWorkspace } from "@/components/chain/ChainWorkspace";
import { PriceForecastPanel } from "@/components/chain/PriceForecast";

type Params = PageProps<"/companies/[companyId]">["params"];

export async function generateStaticParams() {
  const ids = await getCoveredCompanyIds();
  return ids.map((companyId) => ({ companyId }));
}

export async function generateMetadata({ params }: PageProps<"/companies/[companyId]">): Promise<Metadata> {
  const view = await getDependencyChainView((await params).companyId);
  const company = view.companies[view.rootId];
  return {
    title: `${company.name} supply chain`,
    description: `${view.stats.suppliers} suppliers across ${view.stats.depth} tiers and ${view.stats.countries} countries.`,
  };
}

/** Static shell; each part reads the URL inside its own Suspense boundary so navigation stays instant. */
export default function CompanyPage({ params }: PageProps<"/companies/[companyId]">) {
  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      <Suspense fallback={<div className="h-28 animate-pulse rounded-2xl bg-panel" />}>
        <Header params={params} />
      </Suspense>
      <Suspense fallback={<div aria-label="Loading forecast" className="h-56 animate-pulse rounded-2xl bg-panel" />}>
        <Forecast params={params} />
      </Suspense>
      <Suspense fallback={<div className="h-[720px] animate-pulse rounded-2xl bg-panel" />}>
        <Workspace params={params} />
      </Suspense>
    </div>
  );
}

async function Header({ params }: { params: Params }) {
  return <ChainHeader view={await getDependencyChainView((await params).companyId)} />;
}

/** Request-time: reads today's forecast from the depentrade_ml service; renders nothing if the service does not cover the company. */
async function Forecast({ params }: { params: Params }) {
  const view = await getPriceForecastView((await params).companyId);
  return view && <PriceForecastPanel view={view} />;
}

async function Workspace({ params }: { params: Params }) {
  return <ChainWorkspace view={await getDependencyChainView((await params).companyId)} />;
}
