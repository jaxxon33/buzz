import { GitBranch, Hash, Tag } from "lucide-react";

import { Badge } from "@/shared/ui/badge";
import type { RepoRefs } from "../use-repo-refs";

export function RepoRefsSection({
  refs,
  isLoading,
}: {
  refs: RepoRefs | undefined;
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="mt-6 flex items-center gap-2"
        aria-label="Loading branches and tags"
      >
        <div className="h-6 w-20 animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-6 w-16 animate-pulse rounded bg-black/10 dark:bg-white/10" />
      </div>
    );
  }

  const hasRefs = refs && (refs.branches.length > 0 || refs.tags.length > 0);

  return (
    <div className="mt-6">
      {hasRefs ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-black/70 dark:text-white/75">
          {refs.head && (
            <>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                <Badge
                  variant="secondary"
                  className="min-w-0 max-w-full bg-black/5 text-black dark:bg-white/10 dark:text-white"
                >
                  <GitBranch className="mr-1 h-4 w-4 shrink-0" />
                  <span className="truncate" title={refs.head.ref}>
                    {refs.head.ref}
                  </span>
                </Badge>
                {refs.head.sha && (
                  <Badge
                    variant="outline"
                    className="shrink-0 border-black/20 font-mono text-xs text-black/75 dark:border-white/25 dark:text-white/80"
                  >
                    <Hash className="mr-0.5 h-4 w-4" />
                    {refs.head.sha.slice(0, 7)}
                  </Badge>
                )}
              </div>
              <span
                aria-hidden="true"
                className="text-black/40 dark:text-white/40"
              >
                &middot;
              </span>
            </>
          )}
          <span className="flex items-center gap-1">
            <GitBranch className="h-4 w-4 shrink-0" />
            {refs.branches.length}{" "}
            {refs.branches.length === 1 ? "branch" : "branches"}
          </span>
          <span aria-hidden="true" className="text-black/40 dark:text-white/40">
            &middot;
          </span>
          <span className="flex items-center gap-1">
            <Tag className="h-4 w-4 shrink-0" />
            {refs.tags.length} {refs.tags.length === 1 ? "tag" : "tags"}
          </span>
        </div>
      ) : (
        <p className="text-sm text-black/70 dark:text-white/75">
          No commits yet
        </p>
      )}
    </div>
  );
}
