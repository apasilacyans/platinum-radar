// src/components/dashboard/sections.ts

export const ownerSections = [
  { label: "Overview", path: "" },
  { label: "Agents", path: "/agents" },
  { label: "Pages", path: "/pages" },
  { label: "Visits", path: "/visits" },
  { label: "Interests", path: "/interests" },
  { label: "Install", path: "/install" },
] as const;

export const shareSections = ownerSections.filter((section) => section.path !== "/install");

const SECTION_PATHS = ["/install", "/agents", "/pages", "/visits", "/interests"] as const;

// Switching sites keeps the section you are in. A nested agent page returns to that section,
// because the other site does not have the same agent selected.
export function switchedSiteHref(pathname: string, search: string, targetId: string): string {
  const match = pathname.match(/^\/sites\/([^/]+)(\/.*)?$/);
  const id = match?.[1];
  const rest = id && id !== "new" ? (match?.[2] ?? "") : "";
  const section = SECTION_PATHS.find((path) => rest === path || rest.startsWith(`${path}/`)) ?? "";
  const query = search === "" ? "" : search.startsWith("?") ? search : `?${search}`;
  return `/sites/${targetId}${section}${query}`;
}

export function homeSitePath(sites: { id: string }[]): string {
  return sites[0] ? `/sites/${sites[0].id}` : "/sites/new";
}
