// Recherche globale (src-tauri/src/misc.rs).
import { call } from "@/lib/data"
import type { SearchResult } from "@/lib/search-results"

export type { SearchResult } from "@/lib/search-results"

export async function globalSearch(query: string): Promise<SearchResult[]> {
  if (query.trim().length < 2) return []
  return call<SearchResult[]>("global_search", { query })
}
