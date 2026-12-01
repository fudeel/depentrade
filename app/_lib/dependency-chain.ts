import { cacheLife } from "next/cache";
import { notFound } from "next/navigation";
import { CompanyNotFoundError } from "@/core/application/errors";
import { getApplication } from "@/core/container";
import { DependencyChainPresenter } from "@/core/presentation/DependencyChainPresenter";
import { MethodologyPresenter } from "@/core/presentation/MethodologyPresenter";
import type { DependencyChainView, MethodologyView } from "@/core/presentation/view-models";

/*
 * Bridge between the Next.js app and the application layer. View models are
 * plain data, so they can be cached with `use cache` and sent to the client.
 * The dataset ships with the build, hence the long cache lifetime.
 */

async function findDependencyChainView(companyId: string): Promise<DependencyChainView | null> {
  "use cache";
  cacheLife("max");
  try {
    const chain = await getApplication().getDependencyChain.execute({ companyId });
    return new DependencyChainPresenter().present(chain);
  } catch (error) {
    if (error instanceof CompanyNotFoundError) return null;
    throw error;
  }
}

/** View model for a company's chain; renders the 404 page for unknown companies. */
export async function getDependencyChainView(companyId: string): Promise<DependencyChainView> {
  const view = await findDependencyChainView(companyId);
  if (!view) notFound();
  return view;
}

export async function getCoveredCompanyIds(): Promise<string[]> {
  "use cache";
  cacheLife("max");
  const covered = await getApplication().listCoveredCompanies.execute();
  return covered.map(({ company }) => company.id);
}

export async function getMethodologyView(): Promise<MethodologyView> {
  "use cache";
  cacheLife("max");
  return new MethodologyPresenter().present(await getApplication().getMethodology.execute());
}
