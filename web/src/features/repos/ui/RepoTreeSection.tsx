import { File, Folder } from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { TreeEntry } from "../git-client";

function TreeRow({
  entry,
  repoId,
  preview,
}: {
  entry: TreeEntry;
  repoId: string;
  preview: boolean;
}) {
  if (entry.type === "tree") {
    return (
      <div className="flex min-w-0 items-center gap-2 border-b border-black/10 px-3 py-2 text-sm text-black/70 last:border-b-0 dark:border-white/10 dark:text-white/75">
        <Folder className="h-4 w-4 shrink-0 text-black/65 dark:text-white/70" />
        <span className="min-w-0 truncate font-medium" title={entry.name}>
          {entry.name}
        </span>
      </div>
    );
  }

  return (
    <Link
      to="/repos/$repoId/blob/$"
      params={{ repoId, _splat: entry.name }}
      search={preview ? { preview: "repositories" } : undefined}
      className="flex min-w-0 items-center gap-2 border-b border-black/10 px-3 py-2 text-sm text-black last:border-b-0 hover:bg-black/5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-black dark:border-white/10 dark:text-white dark:hover:bg-white/5 dark:focus-visible:ring-white"
    >
      <File className="h-4 w-4 shrink-0 text-black/65 dark:text-white/70" />
      <span className="min-w-0 truncate" title={entry.name}>
        {entry.name}
      </span>
    </Link>
  );
}

export function RepoTreeSection({
  entries,
  isLoading,
  repoId,
  preview = false,
}: {
  entries: TreeEntry[] | undefined;
  isLoading: boolean;
  repoId: string;
  preview?: boolean;
}) {
  if (isLoading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading repository files"
        className="mt-8"
      >
        <div className="rounded-lg border border-black/10 dark:border-white/10">
          {["sk-1", "sk-2", "sk-3", "sk-4", "sk-5"].map((key) => (
            <div
              key={key}
              className="flex items-center gap-2 border-b border-black/10 px-3 py-2 last:border-b-0 dark:border-white/10"
            >
              <div className="h-4 w-4 shrink-0 animate-pulse rounded bg-black/10 dark:bg-white/10" />
              <div className="h-4 w-full max-w-32 animate-pulse rounded bg-black/10 dark:bg-white/10" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!entries || entries.length === 0) {
    return (
      <div className="mt-8 rounded-lg border border-black/10 bg-white/50 p-6 text-center text-sm text-black/70 dark:border-white/10 dark:bg-white/5 dark:text-white/75">
        No files found in this branch.
      </div>
    );
  }

  return (
    <div className="mt-8">
      <div className="overflow-hidden rounded-lg border border-black/10 bg-white/50 dark:border-white/10 dark:bg-white/5">
        {entries.map((entry) => (
          <TreeRow
            key={entry.name}
            entry={entry}
            repoId={repoId}
            preview={preview}
          />
        ))}
      </div>
    </div>
  );
}
