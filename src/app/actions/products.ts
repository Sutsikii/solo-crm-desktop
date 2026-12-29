// Catalogue (src-tauri/src/misc.rs).
import { call, mutate } from "@/lib/data"
import type { BillingType, DepositType, RecurringInterval } from "@/lib/enums"

export type Product = {
  id: string
  name: string
  description: string | null
  price: number
  billingType: BillingType
  recurringInterval: RecurringInterval | null
  depositEnabled: boolean
  depositType: DepositType | null
  depositValue: number | null
  userId: string
  createdAt: string
  updatedAt: string
}

function formToObject(formData: FormData) {
  const out: Record<string, string> = {}
  formData.forEach((value, key) => {
    if (typeof value === "string" && !(key in out)) out[key] = value
  })
  return out
}

export async function getAllProducts() {
  return call<Product[]>("get_all_products")
}

export async function createProduct(formData: FormData) {
  await mutate("create_product", { form: formToObject(formData) })
}

export async function updateProduct(id: string, formData: FormData) {
  await mutate("update_product", { id, form: formToObject(formData) })
}

export async function deleteProduct(id: string) {
  await mutate("delete_product", { id })
}
