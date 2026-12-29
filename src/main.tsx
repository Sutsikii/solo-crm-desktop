// Point d'entrée : thème, pont desktop, journal et routes de l'application.
import { lazy, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, Navigate, RouterProvider } from "react-router"
import "./fonts.css"
import "./globals.css"
import "./palettes.css"
import { installDesktopBridge, setNavigator } from "@/lib/desktop-bridge"
import { initTheme } from "@/lib/theme"
import { installErrorLogging } from "@/lib/log"
import { PLATFORM } from "@/lib/platform"
import MainLayout from "@/pages/layout"
import { NotFound } from "@/pages/not-found"
import Dashboard from "@/pages/dashboard"

// Le tableau de bord (page d'accueil) est chargé tout de suite ; les autres
// pages à la première visite (Suspense dans pages/layout.tsx).
const ContactsPage = lazy(() => import("@/pages/contacts"))
const ContactPage = lazy(() => import("@/pages/contact-detail"))
const InvoicePage = lazy(() => import("@/pages/invoice"))
const QuotePage = lazy(() => import("@/pages/quote"))
const DocumentPage = lazy(() => import("@/pages/document"))
const SpecificationPage = lazy(() => import("@/pages/specification"))
const DevisPage = lazy(() => import("@/pages/all-quotes"))
const InvoicesPage = lazy(() => import("@/pages/all-invoices"))
const RecurringInvoicesPage = lazy(() => import("@/pages/recurring-invoices"))
const FiscalPage = lazy(() => import("@/pages/fiscal"))
const ReceiptsBookPage = lazy(() => import("@/pages/receipts-book"))
const ExpensesPage = lazy(() => import("@/pages/expenses"))
const CalendarPage = lazy(() => import("@/pages/calendar"))
const BoardPage = lazy(() => import("@/pages/board"))
const CatalogPage = lazy(() => import("@/pages/catalog"))
const SettingsPage = lazy(() => import("@/pages/settings"))
const AssistantPage = lazy(() => import("@/pages/assistant"))
const PaperlessPage = lazy(() => import("@/pages/paperless"))
const AdminPage = lazy(() => import("@/pages/admin").then((m) => ({ default: m.AdminPage })))
const AdminMailPage = lazy(() => import("@/pages/admin").then((m) => ({ default: m.AdminMailPage })))

document.documentElement.dataset.platform = PLATFORM
initTheme()
installDesktopBridge()
installErrorLogging()

const toDashboard = <Navigate to="/dashboard" replace />

const router = createBrowserRouter([
  // Pas de connexion dans l'application de bureau : l'app s'ouvre sur le tableau de bord.
  { path: "/", element: toDashboard },
  {
    path: "/dashboard",
    element: <MainLayout />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "assistant", element: <AssistantPage /> },
      { path: "contacts", element: <ContactsPage /> },
      { path: "contacts/companies", element: <ContactsPage key="COMPANY" type="COMPANY" /> },
      { path: "contacts/individuals", element: <ContactsPage key="INDIVIDUAL" type="INDIVIDUAL" /> },
      { path: "contacts/:id", element: <ContactPage /> },
      { path: "contacts/:id/invoices/:invoiceId", element: <InvoicePage /> },
      { path: "contacts/:id/quotes/:quoteId", element: <QuotePage /> },
      { path: "contacts/:id/documents/:docId", element: <DocumentPage /> },
      { path: "contacts/:id/specs/:specId", element: <SpecificationPage /> },
      { path: "administratif/devis", element: <DevisPage /> },
      { path: "administratif/invoices", element: <InvoicesPage /> },
      { path: "administratif/recurrentes", element: <RecurringInvoicesPage /> },
      { path: "administratif/fiscal", element: <FiscalPage /> },
      { path: "administratif/recettes", element: <ReceiptsBookPage /> },
      { path: "administratif/depenses", element: <ExpensesPage /> },
      { path: "calendar", element: <CalendarPage /> },
      { path: "idees", element: <BoardPage /> },
      { path: "catalog", element: <CatalogPage /> },
      { path: "paperless", element: <PaperlessPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "admin", element: <AdminPage /> },
      { path: "admin/mail", element: <AdminMailPage /> },
      { path: "*", element: <NotFound inset /> },
    ],
  },
  { path: "*", element: <NotFound /> },
])

setNavigator((href) => void router.navigate(href))

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)
