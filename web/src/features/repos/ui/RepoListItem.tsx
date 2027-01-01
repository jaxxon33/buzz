import { BookMarked } from "lucide-react";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/shared/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { relativeTime } from "@/shared/lib/relative-time";
import { truncatePubkey } from "@/shared/lib/pubkey";
import type { Repo } from "../use-repos";

export function RepoListItem({
  repo,
  preview = false,
}: {
  repo: Repo;
  preview?: boolean;
}) {
  return (
    <div className="py-6 text-black dark:text-white">
      {/* Row 1: Name + badge */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <BookMarked className="h-4 w-4 shrink-0 text-black/65 dark:text-white/70" />
        <Link
          to="/repos/$repoId"
          params={{ repoId: repo.id }}
          search={preview ? { preview: "repositories" } : undefined}
          className="min-w-0 break-words text-lg font-semibold text-black underline-offset-4 hover:text-black/70 hover:underline focus-visible:rounded-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2 focus-visible:ring-offset-[#F3F3F3] dark:text-white dark:hover:text-white/75 dark:focus-visible:ring-white dark:focus-visible:ring-offset-[#171717]"
        >
          {repo.name}
        </Link>
        <Badge
          variant="outline"
          className="shrink-0 border-black/20 text-black/70 dark:border-white/25 dark:text-white/75"
        >
          Public
        </Badge>
      </div>

      {/* Row 2: Description */}
      {repo.description && (
        <p className="mt-1 line-clamp-2 break-words text-sm text-black/70 dark:text-white/75">
          {repo.description}
        </p>
      )}

      {/* Row 3: Metadata */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-black/70 dark:text-white/75">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`Repository owner ${repo.owner}`}
              className="cursor-default rounded-xs font-mono hover:text-black focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2 focus-visible:ring-offset-[#F3F3F3] dark:hover:text-white dark:focus-visible:ring-white dark:focus-visible:ring-offset-[#171717]"
            >
              {truncatePubkey(repo.owner)}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            <span className="font-mono text-xs break-all">{repo.owner}</span>
          </TooltipContent>
        </Tooltip>
        <span>Updated {relativeTime(repo.createdAt)}</span>
      </div>
    </div>
  );
}
