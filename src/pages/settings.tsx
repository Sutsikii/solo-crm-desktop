// Page /dashboard/settings
import { PageLoading } from "@/components/page-loading"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useSearchParams } from "react-router"
import { getCompanySettings } from "@/app/actions/settings"
import { getFiscalSettings } from "@/app/actions/fiscal"
import { getAppConfig } from "@/app/actions/config"
import { VatSettingsForm } from "@/components/vat-settings-form"
import { CompanySettingsForm } from "@/components/company-settings-form"
import { FiscalSettingsForm } from "@/components/fiscal-settings-form"
import { AdvancedSettingsForm, AssistantSettingsForm, MailSettingsForm, PaperlessSettingsForm } from "@/components/app-config-forms"
import { AppearanceSettings } from "@/components/appearance-settings"
import { UpdateSettings } from "@/components/update-settings"
import { usePageData } from "@/lib/data"

const TABS = ["general", "fiscal", "mail", "paperless", "assistant", "appearance", "updates", "advanced"] as const
type Tab = (typeof TABS)[number]

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground mt-1">{description}</p>
      </div>
      {children}
    </div>
  )
}

export default function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const tabParam = params.get("tab") as Tab | null
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : "general"
  const data = usePageData(() => Promise.all([getCompanySettings(), getFiscalSettings(), getAppConfig()]), [])
  if (!data) return <PageLoading />
  const [settings, fiscalSettings, appConfig] = data

  const initial = {
    name: settings?.name ?? "",
    legalForm: settings?.legalForm ?? "",
    siret: settings?.siret ?? "",
    vatNumber: settings?.vatNumber ?? "",
    address: settings?.address ?? "",
    postalCode: settings?.postalCode ?? "",
    city: settings?.city ?? "",
    phone: settings?.phone ?? "",
    email: settings?.email ?? "",
    website: settings?.website ?? "",
    defaultDepositRate: settings?.defaultDepositRate ? Number(settings.defaultDepositRate) : null,
    iban: settings?.iban ?? "",
    bic: settings?.bic ?? "",
    bankName: settings?.bankName ?? "",
    quoteValidityDays: settings?.quoteValidityDays ? Number(settings.quoteValidityDays) : null,
    quotePaymentTerms: settings?.quotePaymentTerms ?? "",
  }

  const vatInitial = {
    vatSince: settings?.vatSince ?? null,
    defaultVatRate: settings?.defaultVatRate ?? null,
    vatOnDebits: Boolean(settings?.vatOnDebits),
    vatNumber: settings?.vatNumber ?? "",
  }

  const fiscalInitial = {
    declarationFrequency: (fiscalSettings?.declarationFrequency ?? "MONTHLY") as "MONTHLY" | "QUARTERLY",
    activityType: fiscalSettings?.activityType ?? "SERVICES",
    versementLiberatoire: Boolean(fiscalSettings?.versementLiberatoire),
    artisan: Boolean(fiscalSettings?.artisan),
  }

  return (
    <SidebarInset>
        <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
          <div className="flex items-center gap-2 px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-2 data-[orientation=vertical]:h-4"
            />
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="/dashboard">Tableau de bord</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>Paramètres</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>

        <div className="flex flex-1 flex-col gap-6 p-6 pt-4">
          <div>
            <h1 className="text-[28px] font-light tracking-tight">Paramètres</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Tout ce qu&apos;il faut pour configurer Solo CRM sur un nouveau poste.
            </p>
          </div>

          <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })} className="gap-6">
            <TabsList>
              <TabsTrigger value="general">Entreprise</TabsTrigger>
              <TabsTrigger value="fiscal">Fiscalité</TabsTrigger>
              <TabsTrigger value="mail">Messagerie</TabsTrigger>
              <TabsTrigger value="paperless">Paperless</TabsTrigger>
              <TabsTrigger value="assistant">Assistant</TabsTrigger>
              <TabsTrigger value="appearance">Apparence</TabsTrigger>
              <TabsTrigger value="updates">Mises à jour</TabsTrigger>
              <TabsTrigger value="advanced">Avancé</TabsTrigger>
            </TabsList>

            <TabsContent value="general">
              <Section title="Entreprise" description="Ces informations apparaîtront sur vos devis et factures.">
                <CompanySettingsForm key={`${settings?.vatNumber}`} initial={initial} />
              </Section>
            </TabsContent>

            <TabsContent value="fiscal">
              <Section title="Fiscalité" description="Paramètres utilisés pour le calcul des cotisations URSSAF.">
                <FiscalSettingsForm initial={fiscalInitial} />
              </Section>
              <Separator className="my-8 max-w-lg" />
              <Section title="TVA" description="Franchise en base, ou TVA ajoutée à vos devis et factures.">
                <VatSettingsForm key={`${settings?.vatNumber}`} initial={vatInitial} />
              </Section>
            </TabsContent>

            <TabsContent value="mail">
              <Section
                title="Messagerie Gmail"
                description="Compte utilisé pour envoyer devis et factures, et pour retrouver les e-mails reçus de vos contacts."
              >
                <MailSettingsForm config={appConfig} />
              </Section>
            </TabsContent>

            <TabsContent value="paperless">
              <Section
                title="Paperless-ngx"
                description="Archive automatiquement factures, avoirs et devis dans votre Paperless, sur le réseau local."
              >
                <PaperlessSettingsForm config={appConfig} />
              </Section>
            </TabsContent>

            <TabsContent value="assistant">
              <Section
                title="Assistant IA"
                description="Un assistant qui lit les données du CRM et répond à tes questions, avec ton abonnement Claude, Gemini (compte Google) ou une clé API."
              >
                <AssistantSettingsForm config={appConfig} />
              </Section>
            </TabsContent>

            <TabsContent value="appearance">
              <Section title="Apparence" description="Mode et couleurs de l’interface. Les PDF et les e-mails ne changent pas.">
                <AppearanceSettings />
              </Section>
            </TabsContent>

            <TabsContent value="updates">
              <Section
                title="Mises à jour"
                description="Les nouvelles versions sont publiées sur GitHub et installées depuis l’application."
              >
                <UpdateSettings />
              </Section>
            </TabsContent>

            <TabsContent value="advanced">
              <Section title="Avancé" description="Sauvegardes et emplacement des données.">
                <AdvancedSettingsForm config={appConfig} />
              </Section>
            </TabsContent>
          </Tabs>
        </div>
      </SidebarInset>
  )
}
