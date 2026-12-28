/** Returns a refusal message if any candidate matches an entity the user rejected in Due Diligence. Fails open. */
export async function checkCounterpartyBlocked(candidates: Array<string | null | undefined>): Promise<string | null> {
  const list = candidates.map((c) => (c ?? "").trim()).filter(Boolean)
  if (!list.length) return null
  try {
    const res = await fetch("/api/due-diligence/blocked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidates: list }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as { blocked?: string | null }
    return data.blocked ?? null
  } catch {
    return null
  }
}
