import { BookMarked, GitBranch } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useMemo, useState } from "react";

import buzzAppIcon from "@/assets/app-icon@3x.png";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { mockRepos } from "../mock-repos";
import { useRepos } from "../use-repos";
import { ConnectButton } from "./ConnectButton";
import { OrgSidebar } from "./OrgSidebar";
import { RepoListItem } from "./RepoListItem";

type SortOrder = "newest" | "oldest" | "name";

function ListItemSkeleton() {
  return (
    <div className="py-6">
      <div className="flex items-center gap-2">
        <div className="h-4 w-4 shrink-0 animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-5 w-full max-w-48 animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-5 w-14 shrink-0 animate-pulse rounded bg-black/10 dark:bg-white/10" />
      </div>
      <div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-black/10 dark:bg-white/10" />
      <div className="mt-2 flex gap-4">
        <div className="h-3 w-24 animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-3 w-20 animate-pulse rounded bg-black/10 dark:bg-white/10" />
      </div>
    </div>
  );
}

function SearchEmptyState({ onClearSearch }: { onClearSearch: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/5 dark:bg-white/10">
        <GitBranch className="h-7 w-7 text-black/65 dark:text-white/70" />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-black dark:text-white">
        No matching repositories
      </h2>
      <p className="mt-1 max-w-sm text-sm text-black/70 dark:text-white/75">
        Try adjusting or clearing your search term.
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onClearSearch}
        className="mt-4 border-black/15 bg-white text-black hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-black dark:border-white/20 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 dark:focus-visible:ring-white"
      >
        Clear search
      </Button>
    </div>
  );
}

function ReposErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-1 items-center justify-center bg-[#F3F3F3] px-4 py-16 text-center dark:bg-[#171717]"
    >
      <div className="flex w-full max-w-xl flex-col items-center px-6 py-10 sm:px-12 sm:py-12">
        <div
          className="h-16 w-16 overflow-hidden bg-black"
          style={{ borderRadius: "22.37%" }}
        >
          <img alt="Buzz" className="h-full w-full" src={buzzAppIcon} />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-black dark:text-white">
          Could not load repositories
        </h1>
        <p className="mt-2 max-w-md break-words text-sm leading-relaxed text-black/70 dark:text-white/75">
          {message}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onRetry}
            className="border-black/15 bg-white text-black hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-black dark:border-white/20 dark:bg-white/5 dark:text-white dark:hover:bg-white/10 dark:focus-visible:ring-white"
          >
            Try again
          </Button>
          <ConnectButton />
        </div>
      </div>
    </div>
  );
}

function CommunityEmptyState() {
  return (
    <div className="flex flex-1 items-center justify-center bg-[#F3F3F3] px-4 py-16 text-center dark:bg-[#171717]">
      <div className="flex w-full max-w-xl flex-col items-center px-6 py-10 sm:px-12 sm:py-12">
        <div
          className="h-16 w-16 overflow-hidden bg-black"
          style={{ borderRadius: "22.37%" }}
        >
          <img alt="Buzz" className="h-full w-full" src={buzzAppIcon} />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-black dark:text-white">
          This community is empty
        </h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-black/70 dark:text-white/75">
          Repositories pushed to this community will show up here. Open this
          community in the Buzz desktop app to start pushing code.
        </p>
        <ConnectButton className="mt-6" />
      </div>
    </div>
  );
}

export function ReposPage() {
  const preview = import.meta.env.DEV
    ? new URLSearchParams(window.location.search).get("preview")
    : null;
  const showMockRepos = preview === "repositories";
  const showMockEmptyState = preview === "empty";
  const {
    data: fetchedRepos,
    isLoading: isLoadingRepos,
    error,
    refetch,
  } = useRepos({ enabled: !showMockRepos && !showMockEmptyState });
  const repos = showMockRepos
    ? mockRepos
    : showMockEmptyState
      ? []
      : fetchedRepos;
  const isLoading = preview ? false : isLoadingRepos;
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortOrder>("newest");

  useEffect(() => {
    if (error) {
      toast.error("Failed to load repositories", {
        description: error.message,
      });
    }
  }, [error]);

  const filteredRepos = useMemo(() => {
    if (!repos) return [];

    const term = search.toLowerCase();
    let result = repos.filter(
      (r) =>
        r.name.toLowerCase().includes(term) ||
        r.description.toLowerCase().includes(term),
    );

    switch (sort) {
      case "newest":
        result = result.sort((a, b) => b.createdAt - a.createdAt);
        break;
      case "oldest":
        result = result.sort((a, b) => a.createdAt - b.createdAt);
        break;
      case "name":
        result = result.sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        );
        break;
    }

    return result;
  }, [repos, search, sort]);

  if (isLoading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading repositories"
        className="flex w-full flex-1 flex-col gap-8 bg-[#F3F3F3] px-4 py-8 dark:bg-[#171717] lg:flex-row"
      >
        <div className="min-w-0 flex-1">
          <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold text-black dark:text-white">
            <BookMarked className="h-4 w-4" /> Repositories
          </h1>
          <div className="divide-y divide-black/10 dark:divide-white/10">
            {["a", "b", "c", "d", "e"].map((key) => (
              <ListItemSkeleton key={key} />
            ))}
          </div>
        </div>
        <aside className="hidden w-72 shrink-0 lg:block" />
      </div>
    );
  }

  if (error && !repos) {
    return (
      <ReposErrorState
        message={error.message}
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }

  if (!repos || repos.length === 0) {
    return <CommunityEmptyState />;
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-8 bg-[#F3F3F3] px-4 py-8 dark:bg-[#171717] lg:flex-row">
      {/* Main content */}
      <div className="min-w-0 flex-1">
        {/* Mobile-only connect button */}
        <div className="mb-4 lg:hidden">
          <ConnectButton className="w-full" />
        </div>

        <h1 className="mb-4 flex items-center gap-2 text-lg font-semibold text-black dark:text-white">
          <BookMarked className="h-4 w-4" /> Repositories
        </h1>

        {/* Search + Sort bar */}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <Input
            type="search"
            aria-label="Find a repository"
            placeholder="Find a repository..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-0 flex-1 border-black/15 bg-white text-black placeholder:text-black/60 focus-visible:ring-2 focus-visible:ring-black dark:border-white/15 dark:bg-white/5 dark:text-white dark:placeholder:text-white/60 dark:focus-visible:ring-white"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOrder)}
            aria-label="Sort repositories"
            className="h-9 w-full rounded-md border border-black/15 bg-white px-3 py-1 text-sm text-black shadow-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-black dark:border-white/15 dark:bg-[#1f1f1f] dark:text-white dark:focus-visible:ring-white sm:w-auto"
          >
            <option
              value="newest"
              className="bg-white text-black dark:bg-[#1f1f1f] dark:text-white"
            >
              Newest
            </option>
            <option
              value="oldest"
              className="bg-white text-black dark:bg-[#1f1f1f] dark:text-white"
            >
              Oldest
            </option>
            <option
              value="name"
              className="bg-white text-black dark:bg-[#1f1f1f] dark:text-white"
            >
              Name
            </option>
          </select>
        </div>

        <p className="sr-only" aria-live="polite">
          Showing {filteredRepos.length} of {repos.length} repositories
        </p>

        {/* Repo list */}
        {filteredRepos.length > 0 ? (
          <div className="divide-y divide-black/10 dark:divide-white/10">
            {filteredRepos.map((repo) => (
              <RepoListItem key={repo.id} repo={repo} preview={showMockRepos} />
            ))}
          </div>
        ) : (
          <SearchEmptyState onClearSearch={() => setSearch("")} />
        )}
      </div>

      {/* Sidebar */}
      <aside className="w-full shrink-0 border-t border-black/10 pt-6 dark:border-white/10 lg:w-72 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
        <OrgSidebar repos={repos} hideConnectOnMobile />
      </aside>
    </div>
  );
}
