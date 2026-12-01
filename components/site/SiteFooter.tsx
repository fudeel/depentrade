import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-ink-4 sm:px-6">
        <span>Research data · not investment advice</span>
        <Link href="/guide#data" className="hover:text-ink-2">
          Sources &amp; limits
        </Link>
      </div>
    </footer>
  );
}
