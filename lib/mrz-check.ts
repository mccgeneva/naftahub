// ICAO 9303 machine-readable-zone check digits (passports TD3, ID cards TD1).

function charValue(c: string): number {
  if (c >= "0" && c <= "9") return c.charCodeAt(0) - 48
  if (c >= "A" && c <= "Z") return c.charCodeAt(0) - 55
  return 0
}

function checkDigit(field: string): number {
  const weights = [7, 3, 1]
  let sum = 0
  for (let i = 0; i < field.length; i++) sum += charValue(field[i]) * weights[i % 3]
  return sum % 10
}

function matches(field: string, digit: string): boolean {
  if (digit === "<") return /^<*$/.test(field)
  return checkDigit(field) === Number(digit)
}

export interface MrzResult {
  format: "TD3 passport" | "TD1 ID card"
  valid: boolean
  failed: string[]
  documentNumber: string
  birthDate: string
  expiryDate: string
}

const clean = (l: string) => l.toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9<]/g, "")

export function checkMrz(lines: string[]): MrzResult | null {
  const ls = lines.map(clean).filter(Boolean)
  const failed: string[] = []

  if (ls.length >= 2 && ls[ls.length - 1].length === 44) {
    const l2 = ls[ls.length - 1]
    const docNo = l2.slice(0, 9)
    const birth = l2.slice(13, 19)
    const expiry = l2.slice(21, 27)
    if (!matches(docNo, l2[9])) failed.push("Document number")
    if (!matches(birth, l2[19])) failed.push("Date of birth")
    if (!matches(expiry, l2[27])) failed.push("Expiry date")
    const composite = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43)
    if (!matches(composite, l2[43])) failed.push("Composite")
    return { format: "TD3 passport", valid: !failed.length, failed, documentNumber: docNo.replace(/</g, ""), birthDate: birth, expiryDate: expiry }
  }

  if (ls.length >= 3 && ls[0].length === 30 && ls[1].length === 30) {
    const [l1, l2] = ls
    const docNo = l1.slice(5, 14)
    const birth = l2.slice(0, 6)
    const expiry = l2.slice(8, 14)
    if (!matches(docNo, l1[14])) failed.push("Document number")
    if (!matches(birth, l2[6])) failed.push("Date of birth")
    if (!matches(expiry, l2[14])) failed.push("Expiry date")
    const composite = l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29)
    if (!matches(composite, l2[29])) failed.push("Composite")
    return { format: "TD1 ID card", valid: !failed.length, failed, documentNumber: docNo.replace(/</g, ""), birthDate: birth, expiryDate: expiry }
  }

  return null
}
