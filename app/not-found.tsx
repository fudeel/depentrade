import Link from "next/link";
import { ArrowRightIcon } from "@/components/ui/icons";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-start gap-4 px-4 py-28 sm:px-6">
      <span className="num text-sm text-ink-4">404</span>
      <h1 className="text-3xl font-semibold tracking-tight">Not covered yet.</h1>
      <Link href="/" className="flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">
        Back to coverage <ArrowRightIcon className="size-3.5" />
      </Link>
    </div>
  );
}
