import { Outlet, createRootRoute } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-black focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:ring-2 focus:ring-white focus:outline-hidden dark:focus:bg-white dark:focus:text-black dark:focus:ring-black"
      >
        Skip to main content
      </a>
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col outline-hidden"
      >
        <Outlet />
      </main>
    </div>
  );
}
