export type Page =
  | "security"
  | "cookies"
  | "tasks"
  | "help"
  | "user-settings";

export type UsersSub =
  | { mode: "list" }
  | { mode: "create" }
  | { mode: "edit"; userId: string };

export type AppRoute = {
  page: Page;
  users: UsersSub;
};

const PAGE_ALIASES: Record<string, Page> = {
  tasks: "tasks",
  security: "security",
  settings: "security",
  cookies: "cookies",
  // Legacy #/users* → settings (users live under 设置)
  users: "security",
  help: "help",
  "user-settings": "user-settings",
  me: "user-settings",
};

function parseUsersSub(parts: string[], fromIndex: number): UsersSub {
  const a = parts[fromIndex];
  if (a === "new" || a === "create") return { mode: "create" };
  if (a) return { mode: "edit", userId: a };
  return { mode: "list" };
}

export function defaultRoute(): AppRoute {
  return { page: "tasks", users: { mode: "list" } };
}

export function parseHash(rawHash: string): AppRoute {
  const hash = rawHash.replace(/^#\/?/, "").replace(/\/+$/, "");
  if (!hash) return defaultRoute();
  const parts = hash.split("/").filter(Boolean);
  const pageKey = parts[0] ?? "tasks";
  const page = PAGE_ALIASES[pageKey] ?? "tasks";

  // #/settings/users/new|:id  or legacy #/users/new|:id
  if (page === "security") {
    if (pageKey === "users") {
      return { page: "security", users: parseUsersSub(parts, 1) };
    }
    if (parts[1] === "users") {
      return { page: "security", users: parseUsersSub(parts, 2) };
    }
    return { page: "security", users: { mode: "list" } };
  }

  return { page, users: { mode: "list" } };
}

export function toHash(route: AppRoute): string {
  if (route.page === "security") {
    if (route.users.mode === "create") return "#/settings/users/new";
    if (route.users.mode === "edit") {
      return `#/settings/users/${route.users.userId}`;
    }
    return "#/settings";
  }
  if (route.page === "user-settings") return "#/user-settings";
  return `#/${route.page}`;
}

export function readRoute(): AppRoute {
  return parseHash(window.location.hash);
}

/** Push a new history entry (supports browser back/forward). */
export function pushRoute(route: AppRoute): void {
  const next = toHash(route);
  if (window.location.hash === next) {
    // Force hashchange consumers when re-clicking same tab home.
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return;
  }
  window.location.hash = next;
}

/** Replace current history entry (boot / login landing). */
export function replaceRoute(route: AppRoute): void {
  const next = toHash(route);
  const url = `${window.location.pathname}${window.location.search}${next}`;
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function routePageHome(page: Page): AppRoute {
  return { page, users: { mode: "list" } };
}
