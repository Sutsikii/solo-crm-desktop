import { useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import {
  ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  RowSelectionState,
  SortingState,
  useReactTable,
} from "@tanstack/react-table"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ChevronLeft, ChevronRight, Download, Plus, Search, Users } from "lucide-react"
import { columns, type Contact } from "./columns"
import { downloadCsv, formatDateForCsv } from "@/lib/export-csv"
import { CreateContactSheet } from "@/components/create-contact-sheet"
import type { ContactType } from "@/components/contact-type-toggle"

interface DataTableProps {
  data: Contact[]
  title?: string
  defaultType?: ContactType
}

export function DataTable({ data, title = "Contacts", defaultType }: DataTableProps) {
  const router = useRouter()
  const [sorting, setSorting] = useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = useState("")
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  const handleStatusFilter = useCallback((value: string) => {
    setColumnFilters(value !== "ALL" ? [{ id: "status", value }] : [])
  }, [])

  const table = useReactTable({
    data,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onRowSelectionChange: setRowSelection,
    globalFilterFn: (row, _columnId, filterValue) => {
      const search = filterValue.toLowerCase()
      const { firstName, lastName, email, company } = row.original
      return (
        (firstName?.toLowerCase().includes(search) ?? false) ||
        (lastName?.toLowerCase().includes(search) ?? false) ||
        (email?.toLowerCase().includes(search) ?? false) ||
        (company?.toLowerCase().includes(search) ?? false)
      )
    },
    state: {
      sorting,
      globalFilter,
      columnFilters,
      rowSelection,
    },
    initialState: {
      pagination: { pageSize: 10 },
    },
  })

  function handleRowClick(contact: Contact) {
    router.push(`/dashboard/contacts/${contact.id}`)
  }

  const selectedCount = table.getSelectedRowModel().rows.length

  function handleExportCsv() {
    // Exporte la sélection si des lignes sont cochées, sinon tout le résultat filtré
    const source = selectedCount > 0 ? table.getSelectedRowModel() : table.getFilteredRowModel()
    const rows = source.rows.map((row) => {
      const c = row.original
      const name =
        c.firstName && c.lastName ? `${c.firstName} ${c.lastName}` : c.company ?? ""
      return [name, c.company, c.email, c.phone, c.status, formatDateForCsv(c.createdAt)]
    })
    downloadCsv("contacts.csv", [
      ["Nom", "Société", "Email", "Téléphone", "Statut", "Date d'ajout"],
      ...rows,
    ])
  }

  const totalRows = table.getFilteredRowModel().rows.length
  const { pageIndex, pageSize } = table.getState().pagination
  const pageRows = table.getRowModel().rows

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-xs flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            placeholder="Rechercher…"
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            className="bg-muted/60 h-9 rounded-lg border-transparent pl-9 shadow-none focus-visible:bg-background"
          />
        </div>
        <Select
          value={(columnFilters.find((f) => f.id === "status")?.value as string) ?? "ALL"}
          onValueChange={handleStatusFilter}
        >
          <SelectTrigger className="h-9 w-40 rounded-lg shadow-none">
            <SelectValue placeholder="Statut" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Tous les statuts</SelectItem>
            <SelectItem value="LEAD">Lead</SelectItem>
            <SelectItem value="PROSPECT">Prospect</SelectItem>
            <SelectItem value="CLIENT">Client</SelectItem>
            <SelectItem value="INACTIVE">Inactif</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleExportCsv}
          className="text-muted-foreground ml-auto shrink-0"
        >
          <Download className="size-4" />
          {selectedCount > 0 ? `Exporter ${selectedCount} sélectionné${selectedCount > 1 ? "s" : ""}` : "Exporter CSV"}
        </Button>
      </div>

      <div className="bg-card overflow-hidden rounded-xl border">
        <div className="flex items-center gap-3 px-5 py-4">
          <span className="flex size-7 items-center justify-center rounded-md bg-emerald-600 text-white">
            <Users className="size-4" strokeWidth={2.25} />
          </span>
          <h2 className="text-lg font-medium tracking-tight">{title}</h2>
          <span className="text-muted-foreground text-sm tabular-nums">{totalRows}</span>
        </div>

        <Table className="border-t">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                <TableHead className="bg-muted/40 w-12" />
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className="[&_tr:last-child]:border-b">
            {pageRows.length ? (
              pageRows.map((row, i) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() ? "selected" : undefined}
                  className="focus-visible:bg-muted/50 focus-visible:ring-ring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset"
                  tabIndex={0}
                  onClick={() => handleRowClick(row.original)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault()
                      handleRowClick(row.original)
                    }
                  }}
                >
                  <TableCell className="bg-muted/40 text-muted-foreground w-12 text-center text-[13px] tabular-nums">
                    {pageIndex * pageSize + i + 1}
                  </TableCell>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell className="bg-muted/40 w-12" />
                <TableCell
                  colSpan={columns.length}
                  className="text-muted-foreground h-24 text-center"
                >
                  Aucun contact trouvé.
                </TableCell>
              </TableRow>
            )}
            <TableRow className="hover:bg-transparent border-b-0">
              <TableCell className="bg-muted/40 w-12" />
              <TableCell colSpan={columns.length} className="p-0">
                <CreateContactSheet
                  defaultType={defaultType}
                  trigger={
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground hover:bg-muted/60 flex h-12 w-full items-center gap-2 px-3 text-sm transition-colors"
                    >
                      <Plus className="size-4" />
                      Ajouter un contact
                    </button>
                  }
                />
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      {table.getPageCount() > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-muted-foreground text-sm">
            Page {pageIndex + 1} sur {table.getPageCount()}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeft className="size-4" />
              Précédent
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Suivant
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
