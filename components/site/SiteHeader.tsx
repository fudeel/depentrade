import Link from "next/link";
import { BookIcon, BrandMark } from "@/components/ui/icons";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
          <BrandMark />
          Depentrade
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Link href="/" className="rounded-lg px-3 py-1.5 text-ink-3 transition hover:bg-panel hover:text-ink">
            Coverage
          </Link>
          <Link href="/guide" className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-ink-3 transition hover:bg-panel hover:text-ink">
            <BookIcon className="size-3.5" />
            Guide
          </Link>
        </nav>
      </div>
    </header>
  );
}
