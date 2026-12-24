"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Download, FolderOpen, Loader2, Pencil, Search, Trash2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { downloadFile } from "@/lib/download-file"
import { deleteMyPaymasterAgreement } from "@/app/actions/paymaster"
import type { PaymasterAgreement } from "@/lib/paymaster"

export function PaymasterAgreementLibrary({
  agreements,
  editingId,
  onEdit,
  onChanged,
}: {
  agreements: PaymasterAgreement[]
  editingId: string | null
  onEdit: (a: PaymasterAgreement) => void
  onChanged: () => void
}) {
  const [q, setQ] = useState("")
  const [toDelete, setToDelete] = useState<PaymasterAgreement | null>(null)
  const [deleting, setDeleting] = useState(false)

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const sorted = [...agreements].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    if (!needle) return sorted
    return sorted.filter((a) =>
      [a.counterpartyName, a.reference, a.counterpartyEmail].some((v) => v.toLowerCase().includes(needle)),
    )
  }, [agreements, q])

  async function confirmDelete() {
    if (!toDelete) return
    setDeleting(true)
    const res = await deleteMyPaymasterAgreement(toDelete.id)
    setDeleting(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Agreement deleted")
    setToDelete(null)
    onChanged()
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex items-center gap-2">
          <FolderOpen className="size-5 shrink-0 text-primary" aria-hidden />
          <CardTitle className="text-base">My agreements</CardTitle>
          {agreements.length > 0 && <Badge variant="secondary">{agreements.length}</Badge>}
        </div>
        <CardDescription className="text-pretty">
          Every agreement you generate is stored here. Open one to change any term and issue a new version.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {agreements.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No agreements yet. The first one you generate will appear here.
          </p>
        ) : (
          <>
            {agreements.length > 3 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search by client or reference"
                  aria-label="Search agreements"
                  className="h-11 pl-9 text-base"
                />
              </div>
            )}
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {filtered.map((a) => {
                const active = a.id === editingId
                return (
                  <li key={a.id} className={`flex flex-col gap-3 p-3 ${active ? "bg-primary/5" : ""}`}>
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{a.counterpartyName || a.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{a.reference}</p>
                        <p className="text-xs text-muted-foreground">
                          Updated {new Date(a.updatedAt).toLocaleDateString()}
                          {a.version > 1 && ` · created ${new Date(a.createdAt).toLocaleDateString()}`}
                        </p>
                      </div>
                      <Badge variant={active ? "default" : "outline"} className="shrink-0">
                        {active ? "Editing" : `v${a.version}`}
                      </Badge>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" className="h-11 flex-1" onClick={() => onEdit(a)} disabled={active}>
                        <Pencil className="size-4" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        className="h-11 flex-1"
                        disabled={!a.pdfUrl}
                        onClick={() =>
                          a.pdfUrl && downloadFile(a.pdfUrl, `Paymaster-Agreement-${a.reference}-v${a.version}.pdf`)
                        }
                      >
                        <Download className="size-4" aria-hidden />
                        PDF
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 shrink-0 text-destructive"
                        aria-label={`Delete agreement ${a.reference}`}
                        onClick={() => setToDelete(a)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </div>
                  </li>
                )
              })}
              {filtered.length === 0 && (
                <li className="p-4 text-center text-sm text-muted-foreground">No agreement matches your search.</li>
              )}
            </ul>
          </>
        )}
      </CardContent>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this agreement?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete?.reference} with {toDelete?.counterpartyName || "your client"} will be removed from My
              agreements. Copies already sent to your client are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void confirmDelete()
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
